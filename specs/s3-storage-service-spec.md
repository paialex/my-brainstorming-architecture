# S3 Storage Adapter & Archival Service (`s3_storage`) -- Agent Implementation Specification (`AppID 3032`)

> **Target Repository:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`
> **Workspace Mode Note:** Reference blueprints and implementation specification only. Do NOT run deploy commands from the brainstorming workspace.
> **Selected Architecture Pattern:** **Option A -- Amazon S3 General Purpose + S3 Metadata (Iceberg Journal Table) + S3 Conditional Writes (`If-None-Match: *`) + Bidirectional Cross-Region Replication (`ca-central-1` <-> `eu-west-1`)**

---

## 1. Overview & Architecture Fit

The **`s3_storage`** adapter adds a declarative archival and analytics-ready persistence target for validated form submissions without altering the synchronous ingestion code path.

### 1.1 Key Design Principles
1. **Zero Code Changes in `submits-handler`:** `forms_registry.json` already routes `target_services`. Adding `"s3_storage"` to a form entity's `target_services` array enables archival immediately.
2. **Option A Responsibility Split (Thin Orchestrator / Adapter-Owned Mappings):** `stream-processor` focuses strictly on `ConsistentRead` idempotency, parallel adapter dispatch, and 1 consolidated `UpdateItem`. **`s3-storage-adapter` owns `s3-storage-mappings.json`** and its pre-flight regex validation.
   - *Demo Scope Note:* For the initial team demo, **`s3_storage` is the only service with a newly implemented `<service>-mappings.json`** in these specs; `ses`, `ccm`, and `salesforce` each follow the same adapter-owned `<service>-mappings.json` contract.
3. **Pure AWS IAM Authentication (No Unified Auth Service):** Just like `ses-email-sender`, `s3-storage-adapter` uses its IAM execution role inside the Private VPC to call Amazon S3 via VPC Gateway Endpoint + KMS. It does NOT call `oauth-token-fetcher` / Unified Auth Service. (Only external OAuth integrations such as `ccm` and `salesforce` lease tokens through the Unified Auth Service.)
4. **Native S3 Idempotency (`If-None-Match: *`):** Eliminates `HeadObject` round-trips and prevents duplicate overwrites during Lambda ESM retries or DR failovers.
5. **Query-Ready Observability via Amazon S3 Metadata:** Every archived form submission writes sanitized non-PII `x-amz-meta-*` headers that S3 automatically indexes into a managed Apache Iceberg Journal Table for live Athena SQL demos and operational governance.
6. **S3 Metadata Separation & Dev/Demo Data Capture:** PII (`email`, `first_name`, `message`, `metadata.caller`) lives strictly inside the SSE-KMS encrypted JSON body (`archive_envelope`) and NEVER inside S3 object key paths, HTTP `x-amz-meta-*` headers, or S3 Metadata Journal Tables. During dev/demo, `archive_envelope` retains the full incoming `metadata` object (including `caller.origin`, untrimmed `caller.referer`, `caller.page_url`, `caller.client_ip`, `caller.user_agent`, and `recaptcha`).

### 1.2 Regional Availability (Verified)
All required capabilities are available in both production regions (**Primary: `ca-central-1` Canada Central**, **DR: `eu-west-1` Europe Ireland**):
- Amazon S3 General Purpose Buckets & Conditional Writes (`If-None-Match: *`)
- Amazon S3 Metadata (`CreateBucketMetadataConfiguration` -- Iceberg Journal Table & Live Inventory Table)
- Amazon S3 Cross-Region Replication (CRR) with SSE-KMS Multi-Region Keys and S3 Bucket Keys

### 1.3 Naming & Resource Summary

| Component | Identifier | Notes |
|---|---|---|
| Registry Service Key | `s3_storage` | Used in `forms_registry.json` and DynamoDB `services_status.s3_storage` |
| Lambda Function Name | `digitalcontent-3032-lmb-{npr,prd}-s3-storage-adapter` | Python 3.14, `arm64`, 128 MB RAM, 20s timeout, `shared-1` Private VPC |
| Mapping Config File | `src/s3_storage_adapter/s3-storage-mappings.json` | Packaged directly in the Lambda ZIP bundle |
| IAM Role | `Custom-${prefix}-s3-storage` | Least-privilege: `s3:PutObject` (`submissions/*`), `kms:GenerateDataKey`, CloudWatch Logs |
| S3 Archive Bucket | `digitalcontent-{stage}-3032-storage-submits-archive-{region}` | Regional name suffix prevents global namespace collision across `ca-central-1` and `eu-west-1` |
| S3 Access Log Bucket | `digitalcontent-{stage}-3032-storage-submits-logs-{region}` | Encrypted access log target for archive bucket |

---

## 2. Configuration & Data Contracts

### 2.1 `forms_registry.json` Update (`src/submits_handler/forms_registry.json`)

Add `"s3_storage"` to `target_services` for any form entity keyed by `{submit_type}_{submit_subtype}` in the flat `entities` dictionary (see [`specs/submits-handler-spec.md`](./submits-handler-spec.md) for the full schema). Notice how `retail_banking` sends `client_email` and `wealth_management` sends `user_email`, while `s3-storage-mappings.json` normalizes both (as well as `email`) into canonical `"email"`:

```json
{
  "schema_version": "1.0",
  "entities": {
    "contact_us_retail_banking": {
      "submit_type": "contact_us",
      "submit_subtype": "retail_banking",
      "enabled": true,
      "target_services": ["ses", "s3_storage"],
      "recaptcha": {
        "enabled": true,
        "expected_action": "submit_retail",
        "min_score": 0.5
      },
      "validation": {
        "reject_unknown_fields": true,
        "required_fields": ["client_email", "first_name", "last_name", "message"],
        "optional_fields": ["email", "phone", "language"]
      }
    },
    "contact_us_wealth_management": {
      "submit_type": "contact_us",
      "submit_subtype": "wealth_management",
      "enabled": true,
      "target_services": ["ccm", "ses", "salesforce", "s3_storage"],
      "recaptcha": {
        "enabled": true,
        "expected_action": "submit_wealth",
        "min_score": 0.6
      },
      "validation": {
        "reject_unknown_fields": true,
        "required_fields": ["user_email", "phone", "first_name", "last_name"],
        "optional_fields": ["email", "company", "message", "language"]
      }
    },
    "demo_simple": {
      "submit_type": "demo",
      "submit_subtype": "simple",
      "enabled": true,
      "target_services": ["ses", "s3_storage"],
      "recaptcha": {
        "enabled": false,
        "expected_action": "demo_submit",
        "min_score": 0.5
      },
      "validation": {
        "reject_unknown_fields": false,
        "required_fields": [],
        "optional_fields": ["email", "client_email", "user_email", "first_name", "last_name", "message"]
      }
    }
  }
}
```

### 2.2 Mapping Spec (`src/s3_storage_adapter/s3-storage-mappings.json`)

Create `src/s3_storage_adapter/s3-storage-mappings.json` alongside `handler.py` inside the Lambda deployment bundle. To match `forms_registry.json`, it uses a unified flat **`entities`** map keyed by `form_id = f"{submit_type}_{submit_subtype}"`, paired with **`default_aliases`** (normalizing `email`, `client_email`, `user_email`, `contact_email`, `Email` into canonical `"email"`) and a **`default_entity`** fallback:

```json
{
  "service": "s3_storage",
  "schema_version": "1.0",
  "storage_defaults": {
    "key_prefix": "submissions",
    "partition_by": ["submit_type", "submit_subtype", "date"],
    "content_type": "application/json; charset=utf-8",
    "conditional_write": "if_none_match"
  },
  "default_aliases": {
    "email": ["email", "client_email", "user_email", "contact_email", "Email"]
  },
  "default_entity": {
    "default_fields": {
      "schema_name": "nbc_generic_v1",
      "source_channel": "web_portal"
    },
    "field_mappings": {
      "first_name": "first_name",
      "last_name": "last_name",
      "message": "message",
      "phone": "phone",
      "company": "company",
      "language": "locale"
    },
    "s3_user_metadata_fields": [
      "form_id",
      "submit_type",
      "submit_subtype",
      "origin_region",
      "schema_name",
      "source_channel"
    ],
    "validation_rules": {
      "email": {
        "regex": "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$",
        "max_length": 254,
        "error_code": "INVALID_EMAIL"
      }
    }
  },
  "entities": {
    "contact_us_retail_banking": {
      "default_fields": {
        "schema_name": "nbc_contact_us_retail_v1",
        "source_channel": "web_portal"
      },
      "field_aliases": {
        "email": ["client_email", "email", "user_email", "contact_email", "Email"]
      },
      "field_mappings": {
        "first_name": "client_first_name",
        "last_name": "client_last_name",
        "message": "inquiry_text",
        "phone": "client_phone",
        "language": "locale"
      },
      "s3_user_metadata_fields": [
        "form_id",
        "submit_type",
        "submit_subtype",
        "origin_region",
        "schema_name",
        "source_channel"
      ],
      "validation_rules": {
        "email": {
          "regex": "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$",
          "max_length": 254,
          "error_code": "INVALID_EMAIL"
        }
      }
    },
    "contact_us_wealth_management": {
      "default_fields": {
        "schema_name": "nbc_contact_us_wealth_v1",
        "source_channel": "wealth_advisory"
      },
      "field_aliases": {
        "email": ["user_email", "client_email", "email", "contact_email", "Email"]
      },
      "field_mappings": {
        "first_name": "client_first_name",
        "last_name": "client_last_name",
        "phone": "client_phone",
        "company": "client_company",
        "message": "inquiry_text",
        "language": "locale"
      },
      "s3_user_metadata_fields": [
        "form_id",
        "submit_type",
        "submit_subtype",
        "origin_region",
        "schema_name",
        "source_channel"
      ],
      "validation_rules": {
        "email": {
          "regex": "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$",
          "max_length": 254,
          "error_code": "INVALID_EMAIL"
        }
      }
    },
    "demo_simple": {
      "default_fields": {
        "schema_name": "nbc_demo_simple_v1",
        "source_channel": "api_gateway_demo"
      },
      "field_aliases": {
        "email": ["email", "client_email", "user_email", "contact_email", "Email"]
      },
      "field_mappings": {
        "first_name": "first_name",
        "last_name": "last_name",
        "message": "message"
      },
      "s3_user_metadata_fields": [
        "form_id",
        "submit_type",
        "submit_subtype",
        "origin_region",
        "schema_name",
        "source_channel"
      ],
      "validation_rules": {
        "email": {
          "regex": "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$",
          "max_length": 254,
          "error_code": "INVALID_EMAIL"
        }
      }
    }
  }
}
```

#### Mapping, Alias Normalization & Precedence Rules
1. Compute `form_id = f"{submit_type}_{submit_subtype}"`. Look up `entities[form_id]`; if absent, fall back cleanly to `default_entity` (only raise `UNSUPPORTED_FORM_MAPPING` if neither `entities[form_id]` nor `default_entity` is present).
2. Start from a shallow copy of `default_fields` (`schema_name`, `source_channel`).
3. **Alias Normalization (`default_aliases` + entity `field_aliases`):** For each `canonical_key, alias_list`, pick the first alias present in `payload` with a non-empty value and set `mapped_data[canonical_key] = val` (for example, `client_email` or `user_email` transforms into `data["email"]`).
4. **Explicit Renames (`field_mappings`):** Apply remaining `src_key -> dst_key` field renames from `payload` into `mapped_data`.
5. **Pre-Flight Regex Validation:** Evaluate `validation_rules` against normalized `mapped_data` fields (falling back to `payload`). Specifically, validate normalized `data["email"]` against `regex` and `max_length`. On failure, abort BEFORE calling `s3:PutObject` and return `PERMANENT_DATA_ERROR`.
6. **Non-PII S3 User Metadata (`s3_user_metadata_fields`):** ONLY keys listed here (`form_id`, `submit_type`, `submit_subtype`, `origin_region`, `schema_name`, `source_channel`) may be written as `x-amz-meta-*` headers (ASCII <= 256 chars) for Iceberg indexing. Never place email, phone, name, or caller IP in S3 metadata headers.

### 2.3 S3 Object Key & Stored Envelope Contracts

**Object Key Convention (Hive Partitioning for Athena / Iceberg Compatibility):**
```text
{key_prefix}/submit_type={submit_type}/submit_subtype={submit_subtype}/dt={YYYY-MM-DD}/{submission_id}.json
```
Example:
```text
submissions/submit_type=contact_us/submit_subtype=retail_banking/dt=2026-11-27/nbc-0195f3a8-7c4b-7000-8a12-3f9d2b1c4e5f.json
```
Notes:
- Sanitize `submit_type`, `submit_subtype`, and `submission_id` path segments with `^[a-zA-Z0-9_-]+$` so path traversal (`..` or `/`) is impossible.
- Derive `dt` (`YYYY-MM-DD`) from `created_at` UTC date (falling back to current UTC date if absent) so ESM retries on day boundaries resolve to the exact same S3 key and trigger `If-None-Match: *` idempotency properly.

**Stored JSON Object Body Schema:**
```json
{
  "submission_id": "nbc-0195f3a8-7c4b-7000-8a12-3f9d2b1c4e5f",
  "form_id": "contact_us_retail_banking",
  "submit_type": "contact_us",
  "submit_subtype": "retail_banking",
  "origin_region": "ca-central-1",
  "execution_region": "ca-central-1",
  "created_at": "2026-11-27T14:20:10.891Z",
  "stored_at": "2026-11-27T14:20:11.205Z",
  "schema_name": "nbc_contact_us_retail_v1",
  "metadata": {
    "submission_id": "nbc-0195f3a8-7c4b-7000-8a12-3f9d2b1c4e5f",
    "form_id": "contact_us_retail_banking",
    "target_services": ["ses", "s3_storage"],
    "origin_region": "ca-central-1",
    "recaptcha": {
      "enabled": true,
      "mode": "mock",
      "passed": true,
      "score": 0.91
    },
    "caller": {
      "origin": "https://www.nbc.ca",
      "referer": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "x_page_url": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "page_url": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "user_agent": "Mozilla/5.0",
      "client_ip": "198.51.100.42"
    }
  },
  "data": {
    "schema_name": "nbc_contact_us_retail_v1",
    "source_channel": "web_portal",
    "email": "jean.dupont@nbc.ca",
    "client_first_name": "Jean",
    "client_last_name": "Dupont",
    "inquiry_text": "Bonjour, informations SVP.",
    "client_phone": "+15145550199"
  }
}
```

### 2.4 Adapter Invocation & Return Contract (With `stream-processor`)

**Input Event from `stream-processor`:**
```json
{
  "submission_id": "nbc-0195f3a8-7c4b-7000-8a12-3f9d2b1c4e5f",
  "submit_type": "contact_us",
  "submit_subtype": "retail_banking",
  "origin_region": "ca-central-1",
  "execution_region": "ca-central-1",
  "created_at": "2026-11-27T14:20:10.891Z",
  "metadata": {
    "submission_id": "nbc-0195f3a8-7c4b-7000-8a12-3f9d2b1c4e5f",
    "form_id": "contact_us_retail_banking",
    "target_services": ["ses", "s3_storage"],
    "caller": {
      "origin": "https://www.nbc.ca",
      "referer": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "x_page_url": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "page_url": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "user_agent": "Mozilla/5.0",
      "client_ip": "198.51.100.42"
    }
  },
  "payload": {
    "client_email": "jean.dupont@nbc.ca",
    "first_name": "Jean",
    "last_name": "Dupont",
    "message": "Bonjour, informations SVP.",
    "phone": "+15145550199"
  }
}
```

**Typed Outcome Responses (Matching Platform Adapter Standard):**

1. **Success (Created or 412 Idempotent Replay) -- `DISPATCH_ACCEPTED`:**
```json
{
  "outcome": "DISPATCH_ACCEPTED",
  "service": "s3_storage",
  "status": "SENT",
  "http_status": 200,
  "s3_bucket": "digitalcontent-production-3032-storage-submits-archive-ca-central-1",
  "s3_key": "submissions/submit_type=contact_us/submit_subtype=retail_banking/dt=2026-11-27/nbc-0195f3a8-7c4b-7000-8a12-3f9d2b1c4e5f.json",
  "etag": "\"9b2cf535f27731c974343645a3985328\"",
  "version_id": "3HL4kqtJlcpXroDTDmjxbZ6...",
  "idempotent_replay": false
}
```
When S3 returns `412 PreconditionFailed` because the exact key already exists (`If-None-Match: *`), return:
- `outcome`: `"DISPATCH_ACCEPTED"`
- `status`: `"SENT"`
- `http_status`: `200`
- `idempotent_replay`: `true`

2. **Permanent Validation or Config Contract Error -- `PERMANENT_DATA_ERROR`:**
Triggered when `submit_type` is missing from `s3-storage-mappings.json`, required identifier format is invalid, or `validation_rules` (e.g. email regex or `max_length`) fail.
```json
{
  "outcome": "PERMANENT_DATA_ERROR",
  "service": "s3_storage",
  "status": "VALIDATION_FAILED",
  "error_code": "INVALID_EMAIL",
  "error_message": "Field 'email' failed validation rule 'INVALID_EMAIL'."
}
```

3. **Platform / KMS / Bucket Misconfiguration -- `PLATFORM_CONFIG_OR_PAUSED`:**
Triggered on `AccessDenied`, `NoSuchBucket`, `KMS.DisabledException`, `KMS.NotFoundException`, `KMS.InvalidKeyUsageException`. Raises non-200 structured outcome (or let `stream-processor` retain `PENDING`/`RETRY` without counting as payload data corruption).

4. **Transient Infrastructure Error -- `TRANSIENT_ERROR`:**
Triggered on `SlowDown`, `ServiceUnavailable`, `InternalError`, `RequestTimeout`, or endpoint timeouts.

---

## 3. Lambda Reference Implementation (`src/s3_storage_adapter/handler.py`)

### 3.1 Runtime Environment Variables

| Variable | Required | Example | Description |
|---|---|---|---|
| `S3_ARCHIVE_BUCKET_NAME` | Yes | `digitalcontent-dev-3032-storage-submits-archive-ca-central-1` | Regional archive bucket name |
| `S3_KMS_KEY_ARN` | Yes | `arn:aws:kms:ca-central-1:205785239932:key/mrk-...` | Regional KMS CMK ARN for SSE-KMS |
| `AWS_REGION` | Lambda built-in | `ca-central-1` | Current execution region |
| `MAPPINGS_PATH` | Optional | `/var/task/s3-storage-mappings.json` | Override path for tests |
| `POWERTOOLS_METRICS_NAMESPACE` / EMF | Optional | `NBC.DigitalContent.Forms` | CloudWatch EMF namespace |

### 3.2 Complete Reference Code (`src/s3_storage_adapter/handler.py`)

```python
"""Lambda handler for archiving form submissions to Amazon S3 using declarative mappings."""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

_SAFE_SEGMENT_RE = re.compile(r"^[a-zA-Z0-9_-]+$")
_ASCII_META_RE = re.compile(r"[^\x20-\x7e]")

_DEFAULT_MAPPINGS_PATH = Path(__file__).with_name("s3-storage-mappings.json")

_BOTO_CONFIG = Config(
    retries={"total_max_attempts": 2, "mode": "standard"},
    connect_timeout=2,
    read_timeout=5,
)

# Instantiated at module scope so connections and parsed config persist across warm invocations.
_S3_CLIENT = boto3.client("s3", config=_BOTO_CONFIG)
_MAPPINGS_CACHE: dict[str, Any] | None = None


class PermanentMappingError(ValueError):
    """Raised when the submission payload or form mapping fails validation before S3 calls."""

    def __init__(self, error_code: str, message: str) -> None:
        super().__init__(message)
        self.error_code = error_code


def _load_mappings() -> dict[str, Any]:
    """Load and cache s3-storage-mappings.json once per execution environment."""
    global _MAPPINGS_CACHE
    if _MAPPINGS_CACHE is not None:
        return _MAPPINGS_CACHE
    path = Path(os.environ.get("MAPPINGS_PATH", str(_DEFAULT_MAPPINGS_PATH)))
    with path.open("r", encoding="utf-8") as fh:
        _MAPPINGS_CACHE = json.load(fh)
    return _MAPPINGS_CACHE


def _emit_emf(
    event_name: str,
    status: str,
    submit_type: str,
    idempotent_replay: bool = False,
    error_code: str | None = None,
) -> None:
    """Emit structured CloudWatch Embedded Metric Format log without PII."""
    region = os.environ.get("AWS_REGION", "unknown")
    metric_record = {
        "_aws": {
            "Timestamp": int(datetime.now(timezone.utc).timestamp() * 1000),
            "CloudWatchMetrics": [
                {
                    "Namespace": "NBC.DigitalContent.Forms",
                    "Dimensions": [["Service", "Region", "Status"]],
                    "Metrics": [
                        {"Name": "AdapterDispatchCount", "Unit": "Count"},
                    ],
                }
            ],
        },
        "Service": "s3_storage",
        "Region": region,
        "Status": status,
        "AdapterDispatchCount": 1,
        "event": event_name,
        "submit_type": submit_type,
        "idempotent_replay": idempotent_replay,
    }
    if error_code:
        metric_record["error_code"] = error_code
    print(json.dumps(metric_record, separators=(",", ":")))


def _sanitize_segment(name: str, value: str) -> str:
    """Ensure S3 key partition segments contain only safe characters."""
    if not isinstance(value, str) or not _SAFE_SEGMENT_RE.match(value):
        raise PermanentMappingError(
            "INVALID_KEY_SEGMENT",
            f"Segment '{name}' contains disallowed characters for S3 object keys.",
        )
    return value


def _extract_utc_date(created_at: str | None) -> str:
    """Extract YYYY-MM-DD UTC date string from ISO timestamp for deterministic S3 partitioning."""
    if isinstance(created_at, str) and created_at.strip():
        normalized = created_at.strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(normalized).astimezone(timezone.utc)
            return dt.strftime("%Y-%m-%d")
        except ValueError:
            pass
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _map_and_validate_payload(
    submit_type: str,
    submit_subtype: str,
    payload: dict[str, Any],
    mappings_doc: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Normalize aliases (e.g. client_email/user_email -> email), map fields, and validate regex."""
    form_id = f"{submit_type}_{submit_subtype}"
    entities = mappings_doc.get("entities") or {}
    form_cfg = entities.get(form_id)
    if not isinstance(form_cfg, dict):
        form_cfg = mappings_doc.get("default_entity")
    if not isinstance(form_cfg, dict):
        raise PermanentMappingError(
            "UNSUPPORTED_FORM_MAPPING",
            f"No S3 mapping specification found for form entity '{form_id}'.",
        )

    default_fields = form_cfg.get("default_fields", {})
    default_aliases = mappings_doc.get("default_aliases", {})
    entity_aliases = form_cfg.get("field_aliases", {})
    effective_aliases: dict[str, list[str]] = {**default_aliases, **entity_aliases}
    field_mappings = form_cfg.get("field_mappings", {})
    validation_rules = form_cfg.get("validation_rules", {})

    mapped_data: dict[str, Any] = dict(default_fields)

    # 1. Resolve canonical alias fields first (e.g. client_email, user_email, email -> email).
    for canonical_key, alias_keys in effective_aliases.items():
        if not isinstance(alias_keys, list):
            continue
        for alias in alias_keys:
            val = payload.get(alias)
            if val is not None and (not isinstance(val, str) or val.strip()):
                mapped_data[canonical_key] = val.strip() if isinstance(val, str) else val
                break

    # 2. Apply explicit per-entity field renames.
    for src_key, dst_key in field_mappings.items():
        if src_key in payload and payload[src_key] is not None:
            val = payload[src_key]
            mapped_data[dst_key] = val.strip() if isinstance(val, str) else val

    # 3. Pre-flight validation against normalized fields before calling S3.
    for target_field, rule in validation_rules.items():
        if not isinstance(rule, dict):
            continue
        raw_val = mapped_data.get(target_field)
        if raw_val is None:
            raw_val = payload.get(target_field)
        error_code = str(rule.get("error_code", f"INVALID_{target_field.upper()}"))
        if not isinstance(raw_val, str) or not raw_val.strip():
            raise PermanentMappingError(
                error_code,
                f"Field '{target_field}' is required by validation rule '{error_code}'.",
            )
        candidate = raw_val.strip()
        max_len = rule.get("max_length")
        if isinstance(max_len, int) and len(candidate) > max_len:
            raise PermanentMappingError(
                error_code,
                f"Field '{target_field}' exceeds max_length {max_len}.",
            )
        pattern = rule.get("regex")
        if isinstance(pattern, str) and not re.match(pattern, candidate):
            raise PermanentMappingError(
                error_code,
                f"Field '{target_field}' failed regex validation rule '{error_code}'.",
            )

    return mapped_data, form_cfg


def _build_safe_user_metadata(
    context_fields: dict[str, Any],
    allowed_fields: list[str],
) -> dict[str, str]:
    """Build ASCII-safe S3 user metadata strictly from the non-PII allowlist."""
    metadata: dict[str, str] = {}
    for key in allowed_fields:
        val = context_fields.get(key)
        if val is None:
            continue
        clean_key = re.sub(r"[^a-z0-9-]", "-", str(key).lower())
        clean_val = _ASCII_META_RE.sub("", str(val)).strip()[:256]
        if clean_key and clean_val:
            metadata[clean_key] = clean_val
    return metadata


def _classify_client_error(exc: ClientError) -> tuple[str, str, str]:
    """Classify S3/KMS ClientError into platform configuration vs transient retryable error."""
    error_info = exc.response.get("Error", {})
    code = str(error_info.get("Code", "Unknown"))
    message = str(error_info.get("Message", str(exc)))

    platform_codes = {
        "AccessDenied",
        "NoSuchBucket",
        "InvalidBucketName",
        "KMS.DisabledException",
        "KMS.NotFoundException",
        "KMS.InvalidKeyUsageException",
        "InvalidArgument",
    }
    if code in platform_codes or code.startswith("KMS."):
        return "PLATFORM_CONFIG_OR_PAUSED", code, message
    return "TRANSIENT_ERROR", code, message


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """Persist mapped form submission JSON to S3 with conditional write idempotency."""
    bucket_name = os.environ["S3_ARCHIVE_BUCKET_NAME"]
    kms_key_arn = os.environ["S3_KMS_KEY_ARN"]
    execution_region = os.environ.get("AWS_REGION", "unknown")

    submission_id = str(event.get("submission_id", ""))
    submit_type = str(event.get("submit_type", ""))
    submit_subtype = str(event.get("submit_subtype", ""))
    origin_region = str(event.get("origin_region", execution_region))
    created_at = event.get("created_at")
    incoming_metadata = event.get("metadata") if isinstance(event.get("metadata"), dict) else {}
    payload = event.get("payload")

    if not isinstance(payload, dict):
        _emit_emf("s3_put", "VALIDATION_FAILED", submit_type, error_code="INVALID_PAYLOAD")
        return {
            "outcome": "PERMANENT_DATA_ERROR",
            "service": "s3_storage",
            "status": "VALIDATION_FAILED",
            "error_code": "INVALID_PAYLOAD",
            "error_message": "Event payload must be a JSON object.",
        }

    try:
        safe_id = _sanitize_segment("submission_id", submission_id)
        safe_type = _sanitize_segment("submit_type", submit_type)
        safe_subtype = _sanitize_segment("submit_subtype", submit_subtype)
        form_id = f"{safe_type}_{safe_subtype}"
        mappings_doc = _load_mappings()
        mapped_data, form_cfg = _map_and_validate_payload(
            safe_type,
            safe_subtype,
            payload,
            mappings_doc,
        )
    except PermanentMappingError as exc:
        _emit_emf("s3_put", "VALIDATION_FAILED", submit_type, error_code=exc.error_code)
        return {
            "outcome": "PERMANENT_DATA_ERROR",
            "service": "s3_storage",
            "status": "VALIDATION_FAILED",
            "error_code": exc.error_code,
            "error_message": str(exc),
        }

    storage_defaults = mappings_doc.get("storage_defaults", {})
    key_prefix = str(storage_defaults.get("key_prefix", "submissions")).strip("/")
    content_type = str(storage_defaults.get("content_type", "application/json; charset=utf-8"))
    conditional_mode = str(storage_defaults.get("conditional_write", "if_none_match"))
    dt_partition = _extract_utc_date(created_at)

    s3_key = (
        f"{key_prefix}/submit_type={safe_type}/submit_subtype={safe_subtype}"
        f"/dt={dt_partition}/{safe_id}.json"
    )

    stored_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    schema_name = mapped_data.get("schema_name", f"nbc_{form_id}_v1")

    archive_envelope = {
        "submission_id": safe_id,
        "form_id": form_id,
        "submit_type": safe_type,
        "submit_subtype": safe_subtype,
        "origin_region": origin_region,
        "execution_region": execution_region,
        "created_at": created_at,
        "stored_at": stored_at,
        "schema_name": schema_name,
        "metadata": incoming_metadata,
        "data": mapped_data,
    }

    metadata_context = {
        "form_id": form_id,
        "submit_type": safe_type,
        "submit_subtype": safe_subtype,
        "origin_region": origin_region,
        "execution_region": execution_region,
        "schema_name": schema_name,
        "source_channel": mapped_data.get("source_channel"),
    }
    user_metadata = _build_safe_user_metadata(
        metadata_context,
        list(form_cfg.get("s3_user_metadata_fields", [])),
    )

    put_kwargs: dict[str, Any] = {
        "Bucket": bucket_name,
        "Key": s3_key,
        "Body": json.dumps(archive_envelope, ensure_ascii=False).encode("utf-8"),
        "ContentType": content_type,
        "ServerSideEncryption": "aws:kms",
        "SSEKMSKeyId": kms_key_arn,
        "BucketKeyEnabled": True,
        "Metadata": user_metadata,
    }
    if conditional_mode == "if_none_match":
        put_kwargs["IfNoneMatch"] = "*"

    try:
        response = _S3_CLIENT.put_object(**put_kwargs)
        _emit_emf("s3_put", "SENT", safe_type, idempotent_replay=False)
        return {
            "outcome": "DISPATCH_ACCEPTED",
            "service": "s3_storage",
            "status": "SENT",
            "http_status": 200,
            "s3_bucket": bucket_name,
            "s3_key": s3_key,
            "etag": response.get("ETag"),
            "version_id": response.get("VersionId"),
            "idempotent_replay": False,
        }
    except ClientError as exc:
        http_status = exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
        error_code = str(exc.response.get("Error", {}).get("Code", ""))

        # 412 PreconditionFailed means this exact submission_id key was already persisted.
        if error_code == "PreconditionFailed" or http_status == 412:
            _emit_emf("s3_put", "SENT", safe_type, idempotent_replay=True)
            return {
                "outcome": "DISPATCH_ACCEPTED",
                "service": "s3_storage",
                "status": "SENT",
                "http_status": 200,
                "s3_bucket": bucket_name,
                "s3_key": s3_key,
                "idempotent_replay": True,
            }

        outcome, code, msg = _classify_client_error(exc)
        _emit_emf("s3_put", outcome, safe_type, error_code=code)
        return {
            "outcome": outcome,
            "service": "s3_storage",
            "status": "FAILED",
            "http_status": http_status,
            "error_code": code,
            "error_message": msg,
        }
```

### 3.3 Mandatory Unit Tests (`tests/unit/test_s3_storage_adapter.py`)

Any agent implementing this module MUST write and pass these `pytest` test cases using `botocore.stub.Stubber` or mocked S3 client:

| # | Test Case | Setup / Input | Expected Assertion |
|---|---|---|---|
| 1 | `test_happy_path_normalizes_client_email_and_writes_object` | Valid `contact_us_retail_banking` event with `client_email`, `first_name`, `last_name`, `message`, and `metadata.caller` | Calls `put_object` once with `IfNoneMatch="*"`, `ServerSideEncryption="aws:kms"`, `BucketKeyEnabled=True`; `Body` contains `data.email` (from `client_email`), `data.client_first_name`, `data.inquiry_text`, `data.schema_name`, and `metadata.caller`; returns `outcome == "DISPATCH_ACCEPTED"`, `idempotent_replay == False` |
| 2 | `test_normalizes_user_email_for_wealth_management` | Valid `contact_us_wealth_management` event with `user_email`, `phone`, `first_name`, `last_name` | Maps `user_email` to `data.email` cleanly and validates email regex before calling S3 |
| 3 | `test_fallback_to_default_entity_for_unmapped_form` | Event with valid `submit_type="other"`, `submit_subtype="feedback"`, `email="a@nbc.ca"` | Falls back cleanly to `default_entity`, normalizes `email`, and writes object |
| 4 | `test_conditional_write_412_returns_idempotent_success` | Mock `put_object` raising `ClientError` (`Code="PreconditionFailed"`, HTTP `412`) | Returns `outcome == "DISPATCH_ACCEPTED"`, `status == "SENT"`, `http_status == 200`, `idempotent_replay == True` |
| 5 | `test_invalid_email_fails_preflight_without_calling_s3` | `client_email = "not-an-email"` | Does NOT call `put_object`; returns `outcome == "PERMANENT_DATA_ERROR"`, `error_code == "INVALID_EMAIL"` |
| 6 | `test_transient_s3_503_classified_retryable` | Mock `put_object` raising `ClientError` (`Code="ServiceUnavailable"`, HTTP `503`) | Returns `outcome == "TRANSIENT_ERROR"`, `status == "FAILED"` |
| 7 | `test_no_pii_in_s3_user_metadata` | Valid payload with PII + caller metadata | Assert keys/values of `Metadata` passed to `put_object` do NOT contain email, phone, first_name, last_name, message, or caller IP |
| 8 | `test_unsafe_submission_id_rejected` | `submission_id = "../../etc/passwd"` | Does NOT call `put_object`; returns `outcome == "PERMANENT_DATA_ERROR"`, `error_code == "INVALID_KEY_SEGMENT"` |

---

## 4. Stream Processor Wiring (`src/stream_processor/handler.py`)

Update `stream-processor` dispatcher configuration minimally:
1. Add environment variable `S3_STORAGE_ADAPTER_FUNCTION_NAME` (default empty string when feature flag disabled).
2. Add `"s3_storage": os.environ.get("S3_STORAGE_ADAPTER_FUNCTION_NAME", "")` to `SERVICE_ADAPTER_MAP`.
3. Update `Custom-${prefix}-stream-proc` IAM policy to allow `lambda:InvokeFunction` on `arn:aws:lambda:${region}:${account_id}:function:digitalcontent-3032-lmb-${env_prefix}-s3-storage-adapter`.
4. Ensure DynamoDB `services_status.s3_storage` persists `{ "status": "SENT", "s3_bucket": ..., "s3_key": ..., "etag": ..., "idempotent_replay": ... }` on `DISPATCH_ACCEPTED`.

---

## 5. Terraform Reference Blueprints (`02-storage` & `03-compute`)

> Note: Keep Terraform HCL compatible with `NBC-Digital-Portal/digitalcontent-aws-infrastructure` module conventions. Verify AWS Provider version in the target repo before enabling native S3 Metadata Terraform resources.

### 5.1 Layer `02-storage`: S3 Archive Bucket, KMS CRR & S3 Metadata

Create `terraform/02-storage/s3_archive.tf`:

```hcl
# Archive bucket for form submission payloads (deployed in both Primary CA and DR EU)
resource "aws_s3_bucket" "submits_archive" {
  count  = var.enable_s3_storage_adapter ? 1 : 0
  bucket = "digitalcontent-${var.stage}-3032-storage-submits-archive-${var.aws_region}"

  tags = merge(local.common_tags, {
    Name        = "digitalcontent-${var.stage}-3032-storage-submits-archive-${var.aws_region}"
    DataClass   = "Confidential-PII"
    Compliance  = "Law25"
  })
}

# Versioning is mandatory for S3 Cross-Region Replication (CRR)
resource "aws_s3_bucket_versioning" "submits_archive" {
  count  = var.enable_s3_storage_adapter ? 1 : 0
  bucket = aws_s3_bucket.submits_archive[0].id

  versioning_configuration {
    status = "Enabled"
  }
}

# Block all public access (4/4 flags)
resource "aws_s3_bucket_public_access_block" "submits_archive" {
  count  = var.enable_s3_storage_adapter ? 1 : 0
  bucket = aws_s3_bucket.submits_archive[0].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Disable ACLs (BucketOwnerEnforced)
resource "aws_s3_bucket_ownership_controls" "submits_archive" {
  count  = var.enable_s3_storage_adapter ? 1 : 0
  bucket = aws_s3_bucket.submits_archive[0].id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# Enforce SSE-KMS with Multi-Region CMK and S3 Bucket Keys (reduces KMS API calls ~99%)
resource "aws_s3_bucket_server_side_encryption_configuration" "submits_archive" {
  count  = var.enable_s3_storage_adapter ? 1 : 0
  bucket = aws_s3_bucket.submits_archive[0].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = var.kms_key_arn
    }
    bucket_key_enabled = true
  }
}

# Server Access Logging to encrypted audit bucket
resource "aws_s3_bucket_logging" "submits_archive" {
  count  = var.enable_s3_storage_adapter ? 1 : 0
  bucket = aws_s3_bucket.submits_archive[0].id

  target_bucket = aws_s3_bucket.access_logs[0].id
  target_prefix = "s3-access-logs/submits-archive/"
}

# TLS-only and cross-account confused deputy guardrails
resource "aws_s3_bucket_policy" "submits_archive" {
  count  = var.enable_s3_storage_adapter ? 1 : 0
  bucket = aws_s3_bucket.submits_archive[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource = [
          aws_s3_bucket.submits_archive[0].arn,
          "${aws_s3_bucket.submits_archive[0].arn}/*"
        ]
        Condition = {
          Bool = {
            "aws:SecureTransport" = "false"
          }
        }
      },
      {
        Sid       = "DenyIncorrectEncryptionHeader"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.submits_archive[0].arn}/submissions/*"
        Condition = {
          StringNotEquals = {
            "s3:x-amz-server-side-encryption" = "aws:kms"
          }
        }
      }
    ]
  })
}

# Lifecycle: abort failed multipart uploads and enforce Law 25 retention window
resource "aws_s3_bucket_lifecycle_configuration" "submits_archive" {
  count      = var.enable_s3_storage_adapter ? 1 : 0
  bucket     = aws_s3_bucket.submits_archive[0].id
  depends_on = [aws_s3_bucket_versioning.submits_archive]

  rule {
    id     = "cleanup-multipart-and-expire-submissions"
    status = "Enabled"

    filter {
      prefix = "submissions/"
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }

    expiration {
      days = var.s3_archive_retention_days # default = 30 to align with DynamoDB TTL
    }

    noncurrent_version_expiration {
      noncurrent_days = 7
    }
  }
}
```

#### Amazon S3 Metadata Configuration (Iceberg Journal Table)
S3 Metadata (`S3+CreateBucketMetadataConfiguration`, verified available in both `ca-central-1` and `eu-west-1`) automatically provisions an AWS-managed S3 table bucket (`arn:aws:s3tables:<region>:<account_id>:bucket/aws-s3`) hosting a read-only Apache Iceberg **Journal Table** updated in near real time on every `PutObject`.

- **Journal Table:** Required; records object creation/update events + custom non-PII `x-amz-meta-*` fields (`form_id`, `submit_type`, `submit_subtype`, `origin_region`, `schema_name`, `source_channel`). Set `RecordExpiration` (`Expiration = "ENABLED"`, `Days = 30`) to cap Iceberg storage costs.
- **Live Inventory Table (Optional):** Point-in-time catalog; keep `DISABLED` for demo or enable later if fleet storage governance is required.

Terraform / CLI provisioning note:
- If using AWS Provider `>= 6.x` supporting `aws_s3_bucket_metadata_configuration`, configure directly in Terraform with `kms_key_arn` encryption and `journal_table_configuration`.
- If the target repo pins an older AWS Provider `5.x`, provision via `aws_cloudformation_stack` wrapping `AWS::S3::Bucket` MetadataConfiguration or `aws s3api create-bucket-metadata-configuration --bucket <BUCKET_NAME> --metadata-configuration file://metadata-config.json`:

```json
{
  "JournalTableConfiguration": {
    "RecordExpiration": {
      "Expiration": "ENABLED",
      "Days": 30
    },
    "EncryptionConfiguration": {
      "SseAlgorithm": "aws:kms",
      "KmsKeyArn": "<VAR_KMS_KEY_ARN>"
    }
  },
  "InventoryTableConfiguration": {
    "ConfigurationState": "DISABLED"
  }
}
```

**Mandatory KMS Key Policy Statements (`01-foundation` CMK when `SseAlgorithm = "aws:kms"`):**
Per AWS S3 Tables SSE-KMS documentation, the regional KMS CMK policy MUST grant `metadata.s3.amazonaws.com` and `maintenance.s3tables.amazonaws.com` permission to use the key (plus your Lake Formation / Athena service role as needed), otherwise `CreateBucketMetadataConfiguration` fails with `AccessDenied`:

```json
{
  "Sid": "AllowS3MetadataAndTablesMaintenance",
  "Effect": "Allow",
  "Principal": {
    "Service": [
      "metadata.s3.amazonaws.com",
      "maintenance.s3tables.amazonaws.com"
    ]
  },
  "Action": [
    "kms:GenerateDataKey",
    "kms:Decrypt"
  ],
  "Resource": "*",
  "Condition": {
    "StringLike": {
      "kms:EncryptionContext:aws:s3:arn": "arn:aws:s3tables:<REGION>:<ACCOUNT_ID>:bucket/aws-s3/*"
    }
  }
}
```

#### Bidirectional Cross-Region Replication (CRR) for Prod (`ca-central-1` <-> `eu-west-1`)

In `production` (`ca-central-1`) and `production-dr` (`eu-west-1`), configure symmetric CRR rules pointing each regional bucket to its peer:

```hcl
resource "aws_s3_bucket_replication_configuration" "submits_archive_crr" {
  count      = var.enable_s3_storage_adapter && var.enable_dr_replication ? 1 : 0
  depends_on = [aws_s3_bucket_versioning.submits_archive]

  role   = aws_iam_role.s3_archive_replication[0].arn
  bucket = aws_s3_bucket.submits_archive[0].id

  rule {
    id       = "replicate-submissions-to-peer-region"
    priority = 1
    status   = "Enabled"

    filter {
      prefix = "submissions/"
    }

    delete_marker_replication {
      status = "Disabled"
    }

    source_selection_criteria {
      sse_kms_encrypted_objects {
        status = "Enabled"
      }
    }

    destination {
      bucket        = var.peer_archive_bucket_arn
      storage_class = "STANDARD"

      encryption_configuration {
        replica_kms_key_id = var.peer_kms_key_arn
      }

      metrics {
        status = "Enabled"
        event_threshold {
          minutes = 15
        }
      }

      replication_time {
        status = "Disabled" # Enable RTC only if strict 15-min SLA is mandated
      }
    }
  }
}
```

**Why Bidirectional CRR Never Loops Infinitely:**
Amazon S3 attaches `x-amz-replication-status: REPLICA` to replicated objects and **never re-replicates an object whose status is `REPLICA`**. Thus, `CA -> EU` stops at EU, and `EU -> CA` (writes created during DR) stops at CA.

**Replication IAM Role (`aws_iam_role.s3_archive_replication`):**
- Trust policy: `s3.amazonaws.com` with `aws:SourceAccount` and `aws:SourceArn = aws_s3_bucket.submits_archive[0].arn` (confused deputy protection).
- Permissions on source bucket: `s3:GetReplicationConfiguration`, `s3:ListBucket`; on source objects: `s3:GetObjectVersionForReplication`, `s3:GetObjectVersionAcl`, `s3:GetObjectVersionTagging`.
- Permissions on peer bucket objects: `s3:ReplicateObject`, `s3:ReplicateTags`.
- KMS permissions:
  - Source CMK: `kms:Decrypt` with `Condition: { StringLike: { "kms:ViaService": "s3.<source_region>.amazonaws.com" } }`
  - Peer CMK: `kms:Encrypt` with `Condition: { StringLike: { "kms:ViaService": "s3.<peer_region>.amazonaws.com" } }`

### 5.2 Layer `03-compute`: Lambda & Least-Privilege IAM Role

- Function: `digitalcontent-3032-lmb-{npr,prd}-s3-storage-adapter`
- Feature flag: `enable_s3_storage_adapter = true` (default `true` for dev/qa/stage/demo, or gated by env var).
- Config: `runtime = "python3.14"`, `architectures = ["arm64"]`, `memory_size = 128`, `timeout = 20`, VPC subnet IDs (`shared-1`), security group `digitalcontent-3032-sgr-{npr,prd}-lambda`, `SSL_CERT_FILE` + `AWS_CA_BUNDLE` set to `combined-ca-bundle.pem`.
- IAM Permissions (`Custom-${prefix}-s3-storage`):
  - `s3:PutObject` ONLY on `${aws_s3_bucket.submits_archive[0].arn}/submissions/*` (no `s3:DeleteObject`, no `s3:ListBucket`, no `s3:GetObject`).
  - `kms:GenerateDataKey` on regional KMS CMK ARN with `kms:ViaService = "s3.${var.aws_region}.amazonaws.com"`.
  - Standard VPC ENI (`AWSLambdaVPCAccessExecutionRole`) and CloudWatch Logs `logs:CreateLogStream`, `logs:PutLogEvents` scoped to the function log group.

---

## 6. Disaster Recovery (Active-Standby) & Step Function Failback

| Phase | Active Writer Region | S3 Storage & CRR Behavior | Idempotency & Reconciliation |
|---|---|---|---|
| **1. Peacetime** | Canada (`ca-central-1`) | `s3-storage-adapter` writes to `...-submits-archive-ca-central-1`. CRR asynchronously replicates objects and metadata to `...-eu-west-1`. | S3 Metadata Journal Table records events locally in CA; EU receives `REPLICA` objects. |
| **2. Automated Failover** | Ireland (`eu-west-1`) | Route 53 fails traffic to EU. New submissions stamped `origin_region = eu-west-1` write to `...-eu-west-1`. CRR pushes new EU objects back to CA once CA storage recovers. | **Stranded CA submissions** retried via `DR_RETRY`: items already replicated to EU fail `If-None-Match: *` with HTTP `412` -> adapter returns `DISPATCH_ACCEPTED` (`idempotent_replay: true`) without overwriting. Items not yet written before outage are created cleanly in EU. |
| **3. Controlled Failback** | Step Function checks -> Canada (`ca-central-1`) | SRE triggers Failback Step Function workflow. | Step Function checks **DynamoDB Global Table replication lag == 0** AND **S3 CRR `OperationsPendingReplication == 0`** (`AWS/S3` metric on EU archive bucket) before switching Route 53 DNS back to Canada. |

---

## 7. Observability, Security, Cost & Team Demo Runbook

### 7.1 Observability & Security Checklist
- [x] **Encryption in Transit:** Bucket policy denies `aws:SecureTransport == false`.
- [x] **Encryption at Rest:** Mandatory `aws:kms` Multi-Region CMK with `BucketKeyEnabled = true`.
- [x] **Public Access & ACLs:** All 4 `BlockPublicAccess` flags `true`; `BucketOwnerEnforced`.
- [x] **Audit Trail:** S3 Server Access Logging enabled + AWS CloudTrail Management & Data Events (`PutObject`) enabled on the archive bucket, logged to KMS-encrypted destinations.
- [x] **CloudWatch Metrics & Alarms:** Custom EMF `AdapterDispatchCount` (`NBC.DigitalContent.Forms`), S3 `ReplicationLatency` / `OperationsPendingReplication`, and S3 Storage Lens dashboard.

### 7.2 Cost Dimensions (`aws.amazon.com/s3/pricing/`)
Expect low baseline demo cost across these AWS S3 pricing dimensions (verify exact per-GB/per-request rates in `ca-central-1` / `eu-west-1` on [Amazon S3 Pricing](https://aws.amazon.com/s3/pricing/)):
- **S3 Standard Storage** (kept compact via 30-day Lifecycle expiration aligned with DynamoDB TTL).
- **API Requests** (`PUT` requests from Lambda; `0` `HEAD`/`LIST` calls thanks to `If-None-Match: *`).
- **KMS Requests** (minimized ~99% via `BucketKeyEnabled = true`).
- **S3 Metadata** (journal table storage, journal event updates, and automatic Iceberg compaction).
- **Cross-Region Replication** (cross-region data transfer `ca-central-1` <-> `eu-west-1`, Prod only).

### 7.3 Team Demo Walkthrough (4 Steps)
1. **Submit Form (`client_email` Demo):** Send a `POST /submits` request for `submit_type = "contact_us"`, `submit_subtype = "retail_banking"` containing `"client_email": "jean.dupont@nbc.ca"`, `first_name`, `last_name`, and `message`. Confirm `HTTP 202 Accepted` returns `nbc-<uuidv7>`.
2. **Verify Email Normalization, Metadata & Encryption in S3:** Open `digitalcontent-dev-3032-storage-submits-archive-ca-central-1` under `submissions/submit_type=contact_us/submit_subtype=retail_banking/dt=<today>/<submission_id>.json`. Show that `client_email` was normalized into `data.email`, `metadata.caller` (`origin`, untrimmed `referer`, `page_url`) was preserved inside the JSON envelope, SSE-KMS + Bucket Key are enabled, and `x-amz-meta-*` headers remain non-PII.
3. **Query Live Iceberg Table in Athena (No ETL):** Open Amazon Athena (approx. 1 minute after `PutObject`) and query the S3 Metadata Journal Table:
   ```sql
   SELECT
     key,
     size,
     last_modified_date,
     user_metadata['form-id']        AS form_id,
     user_metadata['submit-type']    AS submit_type,
     user_metadata['submit-subtype'] AS submit_subtype,
     user_metadata['origin-region']  AS origin_region,
     user_metadata['schema-name']    AS schema_name
   FROM "s3tablescatalog/aws-s3"."b_digitalcontent_dev_3032_storage_submits_archive"."journal"
   ORDER BY last_modified_date DESC
   LIMIT 10;
   ```
4. **Demonstrate Conditional Write Idempotency:** Replay the same payload to `s3-storage-adapter` with the same `submission_id` and `created_at`. Show S3 returning `412 PreconditionFailed`, which the adapter catches and reports in DynamoDB `services_status.s3_storage` as `status: "SENT"`, `idempotent_replay: true`.

---

## 8. Implementation Checklist for Target Codebase Agent
- [ ] Update `src/submits_handler/forms_registry.json` with `"s3_storage"` in `target_services`.
- [ ] Create `src/s3_storage_adapter/handler.py` and `src/s3_storage_adapter/s3-storage-mappings.json` (flat `entities` + `default_entity` + `default_aliases`).
- [ ] Register `s3_storage` in `src/stream_processor/handler.py` + `S3_STORAGE_ADAPTER_FUNCTION_NAME` env var.
- [ ] Add `terraform/02-storage/s3_archive.tf` (bucket, versioning, KMS + Bucket Key, TLS/SSE bucket policy, access logging, 30-day lifecycle, S3 Metadata v2 journal config + KMS key policy principals, CRR for Prod).
- [ ] Add `s3-storage-adapter` Lambda + least-privilege IAM role in `terraform/03-compute/`.
- [ ] Add and run `tests/unit/test_s3_storage_adapter.py` (all 8 unit tests passing).
- [ ] Update Failback Step Function definition to check S3 `OperationsPendingReplication == 0` prior to DNS switchback.
