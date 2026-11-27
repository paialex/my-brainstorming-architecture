# Submits Handler Lambda (`submits-handler`) -- Agent Implementation Specification (`AppID 3032`)

> **Target Repository:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`
> **Workspace Mode Note:** Reference blueprint and implementation specification only. Do NOT run deploy commands from the brainstorming workspace.
> **Scope:** API Gateway HTTP API v2 (`POST /submits`) ingress Lambda -- declarative `forms_registry.json` (`entities` keyed by `{submit_type}_{submit_subtype}`), 7-step execution pipeline, mock-ready Vault + reCAPTCHA v3 providers for direct API Gateway demos, full HTTP caller metadata enrichment (`x-page-url`, `referer`, `origin`), prefixed RFC 9562 UUIDv7 generation (`nbc-<uuidv7>`), and DynamoDB persistence.

---

## 1. Overview & Architecture Alignment

`submits-handler` is the synchronous ingress gatekeeper of the NBC Digital Content Form Submission Platform (`AppID 3032`). For initial team demos, traffic hits the **API Gateway HTTP API v2 endpoint directly** (`POST /submits`), even before Akamai / corporate F5 / private Route 53 DNS cutover is wired.

### 1.1 Key Design Principles
1. **Direct API Gateway Demo Compatibility:** Accepts standard API Gateway HTTP API v2 Payload Format 2.0 events (`POST /submits`).
2. **Composite Form ID (`{submit_type}_{submit_subtype}`):** Clients send `submit_type` and `submit_subtype` as separate top-level JSON fields; the handler joins them with an underscore (`form_id = f"{submit_type}_{submit_subtype}"`) and performs an `O(1)` lookup inside the flat `entities` map of `forms_registry.json`.
3. **Mock-First, Production-Swappable Dependencies (`SECRETS_MODE` & `RECAPTCHA_MODE`):**
   - `SECRETS_MODE="mock"` (dev/demo default) avoids requiring corporate Vault connectivity while keeping a clean `secret_provider` boundary (`SECRETS_MODE="vault"` for production).
   - `RECAPTCHA_MODE="mock"` (dev/demo default) generates a realistic random score (`0.75` to `0.99`) when reCAPTCHA is enabled on an entity, AND recognizes special trigger tokens (`"mock-bot-token"` or `"fail"`) to simulate a `0.1` bot score and `HTTP 403` rejection live during demos.
4. **Enriched Request Metadata Object + ESM Compatibility:** Every validated submission builds a unified `metadata` object (containing `submission_id`, `form_id`, `target_services`, `origin_region`, `created_at`, `recaptcha`, and full raw HTTP `caller` info including untrimmed `referer`, `origin`, `x-page-url`, `user_agent`, and `client_ip`), while keeping `submission_id` (PK), `status` (`"PENDING"`), `origin_region`, and `execution_region` at top level of the DynamoDB item so AWS Lambda ESM `filter_criteria` works at `$0` cost without code changes.
   - *Data Retention Note (Dev/Demo vs Prod):* During dev and team demos, `metadata.caller` retains maximum raw HTTP request attributes intentionally. Québec Law 25 PII minimization (e.g., IP hashing or field pruning) will be reviewed and applied prior to production go-live.
5. **Fast Fail & Clean UTF-8 Storage:** Payload limits (`<= 64 KB`), unknown field rejection, and reCAPTCHA score thresholds are enforced BEFORE writing to DynamoDB or generating downstream events.

### 1.2 Runtime & Resource Profile

| Attribute | Value | Notes |
|---|---|---|
| Function Name | `digitalcontent-3032-lmb-{npr,prd}-submits-handler` | Deployed in Primary (`ca-central-1`) and Hot-Standby DR (`eu-west-1`) |
| Runtime / Arch | `python3.14` / `arm64` (AWS Graviton2) | Packaged with `forms_registry.json` |
| Memory / Timeout | `256 MB` / `15s` | Sub-50ms P50 target in mock mode; Reserved Concurrency = `30` |
| Trigger | API Gateway HTTP API v2 (`POST /submits`) | Payload Format Version `2.0` |
| IAM Role | `CustomSecretManagement-${prefix}-sub` | `dynamodb:PutItem` on `form-submits` (`submissions`), KMS `GenerateDataKey`, CloudWatch Logs |

---

## 2. Declarative Registry Contract (`src/submits_handler/forms_registry.json`)

The registry uses a flat `entities` dictionary keyed by `{submit_type}_{submit_subtype}`. Adding a new form or switching its downstream targets (such as adding `s3_storage` alongside `ses`) is purely a JSON config edit.

```json
{
  "schema_version": "1.0",
  "entities": {
    "contact_us_retail_banking": {
      "submit_type": "contact_us",
      "submit_subtype": "retail_banking",
      "enabled": true,
      "description": "General retail banking inquiry form (Demo default: SES + S3 Storage, showcases client_email -> email mapping)",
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
      "description": "High-value wealth advisory lead routing across all downstream targets (showcases user_email -> email mapping)",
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
      "description": "Minimal form without reCAPTCHA for smoke checks (accepts email, client_email, or user_email)",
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

### Registry Field Rules
1. **Entity Key Format:** `<submit_type>_<submit_subtype>` (e.g., `"contact_us"` + `"_"` + `"retail_banking"` = `"contact_us_retail_banking"`).
2. **`enabled`:** If `false`, reject requests with HTTP `400` (`FORM_DISABLED`).
3. **`target_services`:** Non-empty list of downstream service keys (supported: `"ccm"`, `"ses"`, `"salesforce"`, `"s3_storage"`). Written into `metadata.target_services` and initialized as `"PENDING"` per service inside `services_status`.
4. **`recaptcha`:**
   - `enabled`: Boolean toggle per entity.
   - `expected_action`: String compared against reCAPTCHA verification result.
   - `min_score`: Float threshold in `[0.0, 1.0]`.
5. **`validation`:**
   - `required_fields`: Keys that MUST be present in `payload` and non-empty (non-None, non-blank strings).
   - `optional_fields`: Additional allowed keys in `payload`.
   - `reject_unknown_fields`: When `true`, any key in `payload` not in `required_fields U optional_fields` triggers HTTP `400` (`UNKNOWN_FIELDS`).

---

## 3. Exact Execution Order (7-Step Pipeline)

All steps execute in strict sequence inside `submits-handler`:

```text
1. Ingress & Payload Guard
   - Enforce raw UTF-8 body <= 65,536 bytes (64 KB) -> HTTP 413 if exceeded
   - Decode base64 if event.isBase64Encoded == true
   - Parse JSON body; verify submit_type, submit_subtype, and dict payload -> HTTP 400
   - Strip any top-level keys inside payload starting with "_" (e.g. _dry_run spoofing prevention)

2. Composite Form Lookup (forms_registry.json)
   - Validate submit_type and submit_subtype match ^[a-z0-9]+(?:[_-][a-z0-9]+)*$ (lowercase alphanumeric/underscore/hyphen)
   - Compute form_id = f"{submit_type}_{submit_subtype}"
   - Lookup registry["entities"].get(form_id) -> HTTP 400 (UNKNOWN_FORM) if missing or enabled == false

3. Declarative Field Validation
   - Verify all entity.validation.required_fields are present and non-empty -> HTTP 400 (MISSING_REQUIRED_FIELDS)
   - If entity.validation.reject_unknown_fields == true: reject any payload key outside required U optional -> HTTP 400 (UNKNOWN_FIELDS)

4. reCAPTCHA Verification & Score Gate
   - If entity.recaptcha.enabled == false: record recaptcha metadata as {enabled: false, mode: "bypassed", passed: true}
   - If entity.recaptcha.enabled == true:
     a. Extract recaptcha_token (from top-level body.recaptcha_token or payload)
     b. If missing/empty in live mode -> HTTP 400; in mock mode allow missing token or require token?
        SPEC DECISION: Require non-empty string recaptcha_token whenever entity.recaptcha.enabled == true so API contract stays identical between demo and prod; return HTTP 400 (MISSING_RECAPTCHA_TOKEN) if absent.
     c. Call secret_provider.get_recaptcha_secret() (returns mock placeholder if SECRETS_MODE="mock", else Vault secret)
     d. Call recaptcha_provider.verify_score(token, secret, expected_action, remote_ip):
        - If RECAPTCHA_MODE == "mock":
          * If token in {"mock-bot-token", "fail"} -> return score=0.10, success=True, action=expected_action, mode="mock"
          * Otherwise -> return random score rounded to 2 decimals in [0.75, 0.99], action=expected_action, mode="mock"
        - If RECAPTCHA_MODE == "live":
          * POST https://www.google.com/recaptcha/api/siteverify (timeout=2.0s) and verify success == True and action == expected_action
     e. Enforce score >= entity.recaptcha.min_score -> HTTP 403 (RECAPTCHA_FAILED) if below threshold

5. Prefixed RFC 9562 UUIDv7 Generation
   - Generate deterministic-sortable UUIDv7 from 48-bit Unix epoch ms + version 7 (0x7) + variant (0b10) + random bits using Python stdlib only
   - Format submission_id = f"nbc-{uuidv7_str}"

6. Metadata Object Enrichment
   - Extract untrimmed HTTP caller attributes from API Gateway v2 event (headers case-insensitive + requestContext.http):
     * origin = headers.get("origin")
     * referer = headers.get("referer")  # stored in full, query string NOT stripped
     * x_page_url = headers.get("x-page-url")
     * page_url = x_page_url or referer or origin
     * user_agent = headers.get("user-agent") or requestContext.http.userAgent
     * client_ip = first IP in x-forwarded-for, else requestContext.http.sourceIp
   - Assemble unified metadata dict containing:
     submission_id, form_id, submit_type, submit_subtype, target_services,
     origin_region, execution_region, created_at, recaptcha, caller

7. DynamoDB PutItem & HTTP 202 Response
   - Convert floats inside item (e.g. recaptcha.score) via Decimal(str(...)) for boto3 DynamoDB compatibility
   - Write item to SUBMISSIONS_TABLE_NAME with ConditionExpression="attribute_not_exists(submission_id)", status="PENDING", and ttl = epoch_now + (TTL_DAYS * 86400)
   - Emit structured CloudWatch EMF metric (NBC.DigitalContent.Forms, without PII)
   - Return HTTP 202 Accepted JSON with submission_id, form_id, status="PENDING", and target_services
```

---

## 4. Reference Python Modules (`src/submits_handler/`)

### 4.1 Environment Variables

| Variable | Default | Description |
|---|---|---|
| `SUBMISSIONS_TABLE_NAME` | Required | DynamoDB table name (`digitalcontent-{stage}-3032-storage-submits`) |
| `RECAPTCHA_MODE` | `"mock"` | `"mock"` (demo/dev random score) or `"live"` (Google `siteverify`) |
| `SECRETS_MODE` | `"mock"` | `"mock"` (demo/dev placeholder) or `"vault"` (corporate Vault `:8200` + KMS fallback) |
| `VAULT_ADDR` | Optional | Corporate Vault endpoint when `SECRETS_MODE="vault"` |
| `RECAPTCHA_SECRET_PATH` | Optional | Vault KV path for Google reCAPTCHA secret key |
| `TTL_DAYS` | `"30"` | Retention days for DynamoDB TTL item expiry |
| `FORMS_REGISTRY_PATH` | `/var/task/forms_registry.json` | Optional override for unit tests |

### 4.2 `src/submits_handler/secret_provider.py`

```python
"""Secret retrieval boundary supporting mock mode for demos and Vault mode for production."""

from __future__ import annotations

import os

_MOCK_RECAPTCHA_SECRET = "mock-recaptcha-secret-for-demo-only"


class SecretRetrievalError(RuntimeError):
    """Raised when a required secret cannot be loaded in live/vault mode."""


def get_recaptcha_secret() -> str:
    """Return the Google reCAPTCHA secret string based on SECRETS_MODE."""
    mode = os.environ.get("SECRETS_MODE", "mock").strip().lower()
    if mode == "mock":
        return _MOCK_RECAPTCHA_SECRET

    if mode == "vault":
        # Lazy handler-level Vault lookup prevents Lambda INIT crashes during Vault outages.
        # Target repo should delegate to common.secret_provider.get_secret(RECAPTCHA_SECRET_PATH).
        raise SecretRetrievalError(
            "SECRETS_MODE='vault' is enabled but corporate Vault integration is not wired yet."
        )

    raise SecretRetrievalError(f"Unsupported SECRETS_MODE value: '{mode}'.")
```

### 4.3 `src/submits_handler/recaptcha_provider.py`

```python
"""Google reCAPTCHA v3 verification boundary with deterministic mock demo support."""

from __future__ import annotations

import json
import os
import random
import urllib.parse
import urllib.request
from dataclasses import dataclass
from urllib.error import URLError

_GOOGLE_SITEVERIFY_URL = "https://www.google.com/recaptcha/api/siteverify"
_FAIL_DEMO_TOKENS = {"mock-bot-token", "fail"}


@dataclass(frozen=True)
class RecaptchaResult:
    """Normalized outcome of a reCAPTCHA score verification check."""

    enabled: bool
    mode: str
    passed: bool
    score: float
    min_score: float
    action: str | None = None
    reason: str | None = None

    def to_metadata_dict(self) -> dict[str, object]:
        """Serialize outcome into JSON-safe metadata representation."""
        data: dict[str, object] = {
            "enabled": self.enabled,
            "mode": self.mode,
            "passed": self.passed,
            "score": self.score,
            "min_score": self.min_score,
        }
        if self.action is not None:
            data["action"] = self.action
        if self.reason is not None:
            data["reason"] = self.reason
        return data


def verify_recaptcha(
    token: str,
    secret: str,
    expected_action: str,
    min_score: float,
    remote_ip: str | None = None,
) -> RecaptchaResult:
    """Verify reCAPTCHA token and evaluate score against configured min_score."""
    mode = os.environ.get("RECAPTCHA_MODE", "mock").strip().lower()

    if mode == "mock":
        if token.strip() in _FAIL_DEMO_TOKENS:
            score = 0.10
            return RecaptchaResult(
                enabled=True,
                mode="mock",
                passed=False,
                score=score,
                min_score=min_score,
                action=expected_action,
                reason="Mock bot token triggered below-threshold demo score.",
            )

        score = round(random.uniform(0.75, 0.99), 2)
        passed = score >= min_score
        return RecaptchaResult(
            enabled=True,
            mode="mock",
            passed=passed,
            score=score,
            min_score=min_score,
            action=expected_action,
            reason=None if passed else "Mock score below threshold.",
        )

    if mode != "live":
        return RecaptchaResult(
            enabled=True,
            mode=mode,
            passed=False,
            score=0.0,
            min_score=min_score,
            action=expected_action,
            reason=f"Unsupported RECAPTCHA_MODE '{mode}'.",
        )

    form_fields = {"secret": secret, "response": token}
    if remote_ip:
        form_fields["remoteip"] = remote_ip
    encoded = urllib.parse.urlencode(form_fields).encode("utf-8")
    req = urllib.request.Request(_GOOGLE_SITEVERIFY_URL, data=encoded, method="POST")

    try:
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        return RecaptchaResult(
            enabled=True,
            mode="live",
            passed=False,
            score=0.0,
            min_score=min_score,
            action=expected_action,
            reason=f"siteverify call failed: {exc}",
        )

    success = bool(body.get("success", False))
    actual_action = body.get("action")
    score = float(body.get("score", 0.0))

    if not success:
        return RecaptchaResult(
            enabled=True,
            mode="live",
            passed=False,
            score=score,
            min_score=min_score,
            action=str(actual_action) if actual_action else None,
            reason="Google siteverify returned success=false.",
        )

    if expected_action and actual_action != expected_action:
        return RecaptchaResult(
            enabled=True,
            mode="live",
            passed=False,
            score=score,
            min_score=min_score,
            action=str(actual_action) if actual_action else None,
            reason=f"Action mismatch: expected '{expected_action}', got '{actual_action}'.",
        )

    passed = score >= min_score
    return RecaptchaResult(
        enabled=True,
        mode="live",
        passed=passed,
        score=score,
        min_score=min_score,
        action=str(actual_action) if actual_action else expected_action,
        reason=None if passed else f"Score {score} below min_score {min_score}.",
    )
```

### 4.4 `src/submits_handler/handler.py`

```python
"""API Gateway HTTP API v2 ingress handler for validated form submissions."""

from __future__ import annotations

import base64
import json
import os
import re
import time
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from . import recaptcha_provider, secret_provider

_MAX_PAYLOAD_BYTES = 65_536
_FORM_PART_RE = re.compile(r"^[a-z0-9]+(?:[_-][a-z0-9]+)*$")
_DEFAULT_REGISTRY_PATH = Path(__file__).with_name("forms_registry.json")

_BOTO_CONFIG = Config(
    retries={"total_max_attempts": 2, "mode": "standard"},
    connect_timeout=2,
    read_timeout=3,
)

# Reuse module-scoped DynamoDB resource and cached registry across warm Lambda invocations.
_DDB_RESOURCE = boto3.resource("dynamodb", config=_BOTO_CONFIG)
_REGISTRY_CACHE: dict[str, Any] | None = None


def _load_registry() -> dict[str, Any]:
    """Load and cache forms_registry.json once per execution environment."""
    global _REGISTRY_CACHE
    if _REGISTRY_CACHE is not None:
        return _REGISTRY_CACHE
    path = Path(os.environ.get("FORMS_REGISTRY_PATH", str(_DEFAULT_REGISTRY_PATH)))
    with path.open("r", encoding="utf-8") as fh:
        _REGISTRY_CACHE = json.load(fh)
    return _REGISTRY_CACHE


def _generate_prefixed_uuidv7() -> str:
    """Generate RFC 9562 time-ordered UUIDv7 prefixed with 'nbc-' using stdlib only."""
    ts_ms = time.time_ns() // 1_000_000
    rand_bytes = os.urandom(10)
    rand_a = int.from_bytes(rand_bytes[0:2], "big") & 0x0FFF
    rand_b = int.from_bytes(rand_bytes[2:10], "big") & 0x3FFFFFFFFFFFFFFF

    uuid_int = (ts_ms & 0xFFFFFFFFFFFF) << 80
    uuid_int |= 0x7 << 76
    uuid_int |= rand_a << 64
    uuid_int |= 0b10 << 62
    uuid_int |= rand_b
    return f"nbc-{uuid.UUID(int=uuid_int)}"


def _to_dynamodb_safe(obj: Any) -> Any:
    """Recursively convert float values to Decimal so boto3 DynamoDB accepts them."""
    if isinstance(obj, float):
        return Decimal(str(obj))
    if isinstance(obj, dict):
        return {k: _to_dynamodb_safe(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_to_dynamodb_safe(v) for v in obj]
    return obj


def _json_response(status_code: int, body: dict[str, Any]) -> dict[str, Any]:
    """Format an API Gateway HTTP API v2 JSON response."""
    return {
        "statusCode": status_code,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, ensure_ascii=False),
    }


def _emit_emf(
    event_name: str,
    status_code: int,
    form_id: str,
    error_code: str | None = None,
) -> None:
    """Emit structured CloudWatch EMF log entry without PII."""
    region = os.environ.get("AWS_REGION", "unknown")
    record = {
        "_aws": {
            "Timestamp": int(time.time() * 1000),
            "CloudWatchMetrics": [
                {
                    "Namespace": "NBC.DigitalContent.Forms",
                    "Dimensions": [["Service", "Region", "StatusCode"]],
                    "Metrics": [{"Name": "SubmissionCount", "Unit": "Count"}],
                }
            ],
        },
        "Service": "submits-handler",
        "Region": region,
        "StatusCode": str(status_code),
        "SubmissionCount": 1,
        "event": event_name,
        "form_id": form_id,
    }
    if error_code:
        record["error_code"] = error_code
    print(json.dumps(record, separators=(",", ":")))


def _decode_raw_body(event: dict[str, Any]) -> bytes:
    """Extract raw UTF-8 request body bytes from API Gateway v2 event."""
    raw_body = event.get("body")
    if raw_body is None:
        return b""
    if not isinstance(raw_body, str):
        return json.dumps(raw_body).encode("utf-8")
    if event.get("isBase64Encoded"):
        return base64.b64decode(raw_body)
    return raw_body.encode("utf-8")


def _extract_caller_metadata(event: dict[str, Any]) -> dict[str, str | None]:
    """Capture HTTP caller origin, full untrimmed referer, page URL, IP, and User-Agent."""
    raw_headers = event.get("headers") or {}
    headers = {str(k).lower(): str(v) for k, v in raw_headers.items() if v is not None}

    http_ctx = (event.get("requestContext") or {}).get("http") or {}
    origin = headers.get("origin")
    referer = headers.get("referer")
    x_page_url = headers.get("x-page-url")
    page_url = x_page_url or referer or origin

    user_agent = headers.get("user-agent") or http_ctx.get("userAgent")
    xff = headers.get("x-forwarded-for")
    client_ip = xff.split(",")[0].strip() if xff else http_ctx.get("sourceIp")

    return {
        "origin": origin,
        "referer": referer,
        "x_page_url": x_page_url,
        "page_url": page_url,
        "user_agent": user_agent,
        "client_ip": client_ip,
    }


def _validate_fields(
    payload: dict[str, Any],
    validation_cfg: dict[str, Any],
) -> tuple[str, str] | None:
    """Validate required fields and unknown key policy; return (error_code, msg) or None."""
    required_fields = list(validation_cfg.get("required_fields", []))
    optional_fields = list(validation_cfg.get("optional_fields", []))
    reject_unknown = bool(validation_cfg.get("reject_unknown_fields", True))

    missing = []
    for field in required_fields:
        val = payload.get(field)
        if val is None or (isinstance(val, str) and not val.strip()):
            missing.append(field)
    if missing:
        return (
            "MISSING_REQUIRED_FIELDS",
            f"Missing or empty required fields: {', '.join(missing)}.",
        )

    if reject_unknown:
        allowed = set(required_fields) | set(optional_fields)
        unknown = sorted(k for k in payload.keys() if k not in allowed)
        if unknown:
            return (
                "UNKNOWN_FIELDS",
                f"Disallowed payload fields submitted: {', '.join(unknown)}.",
            )

    return None


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """Validate, verify reCAPTCHA, enrich with metadata, and persist submission to DynamoDB."""
    table_name = os.environ["SUBMISSIONS_TABLE_NAME"]
    execution_region = os.environ.get("AWS_REGION", "ca-central-1")
    ttl_days = int(os.environ.get("TTL_DAYS", "30"))

    # Step 1: Payload Guard (<= 64 KB) + JSON parse
    try:
        raw_bytes = _decode_raw_body(event)
    except Exception:
        _emit_emf("ingress", 400, "unknown", "INVALID_BASE64")
        return _json_response(400, {"error_code": "INVALID_BASE64", "message": "Invalid base64 request body."})

    if not raw_bytes:
        _emit_emf("ingress", 400, "unknown", "EMPTY_BODY")
        return _json_response(400, {"error_code": "EMPTY_BODY", "message": "Request body is required."})

    if len(raw_bytes) > _MAX_PAYLOAD_BYTES:
        _emit_emf("ingress", 413, "unknown", "PAYLOAD_TOO_LARGE")
        return _json_response(
            413,
            {"error_code": "PAYLOAD_TOO_LARGE", "message": "Payload exceeds 64 KB limit."},
        )

    try:
        body = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        _emit_emf("ingress", 400, "unknown", "INVALID_JSON")
        return _json_response(400, {"error_code": "INVALID_JSON", "message": "Body must be valid UTF-8 JSON."})

    if not isinstance(body, dict):
        _emit_emf("ingress", 400, "unknown", "INVALID_JSON")
        return _json_response(400, {"error_code": "INVALID_JSON", "message": "JSON body must be an object."})

    submit_type = body.get("submit_type")
    submit_subtype = body.get("submit_subtype")
    raw_payload = body.get("payload")

    if (
        not isinstance(submit_type, str)
        or not isinstance(submit_subtype, str)
        or not _FORM_PART_RE.match(submit_type)
        or not _FORM_PART_RE.match(submit_subtype)
    ):
        _emit_emf("ingress", 400, "unknown", "INVALID_FORM_IDENTIFIERS")
        return _json_response(
            400,
            {
                "error_code": "INVALID_FORM_IDENTIFIERS",
                "message": "Both 'submit_type' and 'submit_subtype' must be lowercase snake/kebab identifiers.",
            },
        )

    if not isinstance(raw_payload, dict):
        _emit_emf("ingress", 400, f"{submit_type}_{submit_subtype}", "INVALID_PAYLOAD")
        return _json_response(
            400,
            {"error_code": "INVALID_PAYLOAD", "message": "'payload' must be a JSON object."},
        )

    # Strip reserved underscore keys from client input to prevent control-key spoofing.
    clean_payload = {k: v for k, v in raw_payload.items() if not str(k).startswith("_")}

    # Step 2: Composite form_id lookup in forms_registry.json
    form_id = f"{submit_type}_{submit_subtype}"
    registry = _load_registry()
    entity = (registry.get("entities") or {}).get(form_id)
    if not isinstance(entity, dict):
        _emit_emf("ingress", 400, form_id, "UNKNOWN_FORM")
        return _json_response(
            400,
            {"error_code": "UNKNOWN_FORM", "message": f"Form entity '{form_id}' is not registered."},
        )

    if not entity.get("enabled", True):
        _emit_emf("ingress", 400, form_id, "FORM_DISABLED")
        return _json_response(
            400,
            {"error_code": "FORM_DISABLED", "message": f"Form entity '{form_id}' is disabled."},
        )

    # Step 3: Declarative field validation
    field_err = _validate_fields(clean_payload, entity.get("validation") or {})
    if field_err is not None:
        err_code, err_msg = field_err
        _emit_emf("ingress", 400, form_id, err_code)
        return _json_response(400, {"error_code": err_code, "message": err_msg})

    # Step 4: reCAPTCHA verification & score check
    caller_meta = _extract_caller_metadata(event)
    recaptcha_cfg = entity.get("recaptcha") or {}
    if bool(recaptcha_cfg.get("enabled", True)):
        token = body.get("recaptcha_token")
        if not isinstance(token, str) or not token.strip():
            _emit_emf("ingress", 400, form_id, "MISSING_RECAPTCHA_TOKEN")
            return _json_response(
                400,
                {"error_code": "MISSING_RECAPTCHA_TOKEN", "message": "'recaptcha_token' is required for this form."},
            )
        try:
            secret = secret_provider.get_recaptcha_secret()
        except secret_provider.SecretRetrievalError as exc:
            _emit_emf("ingress", 500, form_id, "SECRET_RETRIEVAL_FAILED")
            return _json_response(500, {"error_code": "SECRET_RETRIEVAL_FAILED", "message": str(exc)})

        expected_action = str(recaptcha_cfg.get("expected_action", form_id))
        min_score = float(recaptcha_cfg.get("min_score", 0.5))
        recap_result = recaptcha_provider.verify_recaptcha(
            token=token,
            secret=secret,
            expected_action=expected_action,
            min_score=min_score,
            remote_ip=caller_meta.get("client_ip"),
        )
        if not recap_result.passed:
            _emit_emf("ingress", 403, form_id, "RECAPTCHA_FAILED")
            return _json_response(
                403,
                {
                    "error_code": "RECAPTCHA_FAILED",
                    "message": recap_result.reason or "reCAPTCHA verification failed.",
                    "score": recap_result.score,
                    "min_score": recap_result.min_score,
                },
            )
        recaptcha_meta = recap_result.to_metadata_dict()
    else:
        recaptcha_meta = {"enabled": False, "mode": "bypassed", "passed": True}

    # Step 5: Prefixed UUIDv7 generation
    submission_id = _generate_prefixed_uuidv7()
    now_epoch = int(time.time())
    created_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    target_services = list(entity.get("target_services", []))

    # Step 6: Metadata enrichment
    metadata_obj = {
        "submission_id": submission_id,
        "form_id": form_id,
        "submit_type": submit_type,
        "submit_subtype": submit_subtype,
        "target_services": target_services,
        "origin_region": execution_region,
        "execution_region": execution_region,
        "created_at": created_at,
        "recaptcha": recaptcha_meta,
        "caller": caller_meta,
    }

    services_status = {svc: {"status": "PENDING"} for svc in target_services}

    item = {
        "submission_id": submission_id,
        "form_id": form_id,
        "submit_type": submit_type,
        "submit_subtype": submit_subtype,
        "status": "PENDING",
        "origin_region": execution_region,
        "execution_region": execution_region,
        "created_at": created_at,
        "updated_at": created_at,
        "ttl": now_epoch + (ttl_days * 86_400),
        "metadata": metadata_obj,
        "payload": clean_payload,
        "services_status": services_status,
    }

    # Step 7: DynamoDB PutItem & HTTP 202 Accepted
    table = _DDB_RESOURCE.Table(table_name)
    try:
        table.put_item(
            Item=_to_dynamodb_safe(item),
            ConditionExpression="attribute_not_exists(submission_id)",
        )
    except ClientError as exc:
        code = str(exc.response.get("Error", {}).get("Code", "DynamoDBError"))
        _emit_emf("ingress", 500, form_id, code)
        return _json_response(
            500,
            {"error_code": "PERSISTENCE_ERROR", "message": f"Failed to persist submission ({code})."},
        )

    _emit_emf("ingress", 202, form_id)
    return _json_response(
        202,
        {
            "submission_id": submission_id,
            "form_id": form_id,
            "status": "PENDING",
            "target_services": target_services,
            "created_at": created_at,
        },
    )
```

---

## 5. API Contracts & Live Demo Guide

### 5.1 Incoming Request (`POST /submits`)
```json
{
  "submit_type": "contact_us",
  "submit_subtype": "retail_banking",
  "recaptcha_token": "demo-browser-token-001",
  "payload": {
    "client_email": "jean.dupont@nbc.ca",
    "first_name": "Jean",
    "last_name": "Dupont",
    "message": "Bonjour, j'aimerais ouvrir un compte.",
    "phone": "+15145550199"
  }
}
```

### 5.2 HTTP `202 Accepted` Response
```json
{
  "submission_id": "nbc-019a5d3b-4c21-71a0-8f12-9e3c1b2a4d5f",
  "form_id": "contact_us_retail_banking",
  "status": "PENDING",
  "target_services": ["ses", "s3_storage"],
  "created_at": "2026-11-27T14:52:00.123456Z"
}
```

### 5.3 Resulting DynamoDB Item (`form-submits`)
```json
{
  "submission_id": "nbc-019a5d3b-4c21-71a0-8f12-9e3c1b2a4d5f",
  "form_id": "contact_us_retail_banking",
  "submit_type": "contact_us",
  "submit_subtype": "retail_banking",
  "status": "PENDING",
  "origin_region": "ca-central-1",
  "execution_region": "ca-central-1",
  "created_at": "2026-11-27T14:52:00.123456Z",
  "updated_at": "2026-11-27T14:52:00.123456Z",
  "ttl": 1798469520,
  "metadata": {
    "submission_id": "nbc-019a5d3b-4c21-71a0-8f12-9e3c1b2a4d5f",
    "form_id": "contact_us_retail_banking",
    "submit_type": "contact_us",
    "submit_subtype": "retail_banking",
    "target_services": ["ses", "s3_storage"],
    "origin_region": "ca-central-1",
    "execution_region": "ca-central-1",
    "created_at": "2026-11-27T14:52:00.123456Z",
    "recaptcha": {
      "enabled": true,
      "mode": "mock",
      "passed": true,
      "score": 0.89,
      "min_score": 0.5,
      "action": "submit_retail"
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
  "payload": {
    "client_email": "jean.dupont@nbc.ca",
    "first_name": "Jean",
    "last_name": "Dupont",
    "message": "Bonjour, j'aimerais ouvrir un compte.",
    "phone": "+15145550199"
  },
  "services_status": {
    "ses": {"status": "PENDING"},
    "s3_storage": {"status": "PENDING"}
  }
}
```

### 5.4 HTTP Error Matrix

| Status | `error_code` | Trigger Condition | DynamoDB Called? |
|---|---|---|---|
| `400` | `EMPTY_BODY`, `INVALID_JSON`, `INVALID_BASE64` | Malformed or missing HTTP body | No |
| `400` | `INVALID_FORM_IDENTIFIERS`, `UNKNOWN_FORM`, `FORM_DISABLED` | Invalid `submit_type`/`submit_subtype` or missing/disabled entity in `forms_registry.json` | No |
| `400` | `MISSING_REQUIRED_FIELDS`, `UNKNOWN_FIELDS` | Registry `validation` failure | No |
| `400` | `MISSING_RECAPTCHA_TOKEN` | Entity requires reCAPTCHA, token omitted | No |
| `403` | `RECAPTCHA_FAILED` | Mock or live score `< min_score` (or action mismatch) | No |
| `413` | `PAYLOAD_TOO_LARGE` | Body > 64 KB (`65,536` bytes) | No |
| `500` | `SECRET_RETRIEVAL_FAILED`, `PERSISTENCE_ERROR` | Vault failure (`SECRETS_MODE=vault`) or DynamoDB `PutItem` failure | Yes (PutItem only) |

### 5.5 Live API Gateway Demo Commands (`curl`)

**1. Happy Path (`SES + S3 Storage`, with `client_email` -> `email` normalization demo and full untrimmed `Referer` / `X-Page-Url`):**
```bash
curl -sS -X POST "https://<API_GW_ID>.execute-api.ca-central-1.amazonaws.com/submits" \
  -H "Content-Type: application/json" \
  -H "Origin: https://www.nbc.ca" \
  -H "Referer: https://www.nbc.ca/personal/contact-us?utm_source=team-demo&campaign=v1" \
  -H "X-Page-Url: https://www.nbc.ca/personal/contact-us?utm_source=team-demo&campaign=v1" \
  -d '{
    "submit_type": "contact_us",
    "submit_subtype": "retail_banking",
    "recaptcha_token": "demo-valid-token",
    "payload": {
      "client_email": "jean.dupont@nbc.ca",
      "first_name": "Jean",
      "last_name": "Dupont",
      "message": "Hello from API Gateway demo"
    }
  }' | jq .
```

**2. Simulated Bot Rejection (`HTTP 403` using `mock-bot-token`):**
```bash
curl -i -sS -X POST "https://<API_GW_ID>.execute-api.ca-central-1.amazonaws.com/submits" \
  -H "Content-Type: application/json" \
  -d '{
    "submit_type": "contact_us",
    "submit_subtype": "retail_banking",
    "recaptcha_token": "mock-bot-token",
    "payload": {
      "client_email": "bot@example.com",
      "first_name": "Bot",
      "last_name": "User",
      "message": "Spam attempt"
    }
  }'
```

---

## 6. Mandatory `pytest` Unit Test Matrix (`tests/unit/test_submits_handler.py`)

Any coding agent implementing `submits-handler` MUST create and pass all 9 tests using mocked DynamoDB (`botocore.stub.Stubber` or `moto`):

| # | Test Case | Expected Result |
|---|---|---|
| 1 | `test_happy_path_persists_with_metadata_and_uuidv7` | Composite lookup `contact_us_retail_banking` succeeds; `submission_id` starts with `nbc-`; `status == "PENDING"`; `metadata.target_services == ["ses", "s3_storage"]`; `DynamoDB.put_item` called once; returns `202` |
| 2 | `test_caller_metadata_keeps_full_untrimmed_referer_and_x_page_url` | Full `referer` query params (`?utm_source=a&b=2`) preserved untrimmed; `metadata.caller.page_url` prioritizes `x-page-url` over `referer` |
| 3 | `test_strips_underscore_keys_from_client_payload` | Submitting `_dry_run: true` inside `payload` strips `_dry_run` before saving (does NOT trigger `UNKNOWN_FIELDS` or persist `_dry_run`) |
| 4 | `test_rejects_payload_over_64kb_with_413` | 66 KB body returns `413 PAYLOAD_TOO_LARGE` without calling DynamoDB |
| 5 | `test_unknown_composite_form_id_returns_400` | Unknown `submit_type`/`submit_subtype` returns `400 UNKNOWN_FORM` without calling DynamoDB |
| 6 | `test_missing_required_or_unknown_fields_returns_400` | Missing required `client_email` on `retail_banking` returns `400 MISSING_REQUIRED_FIELDS`; extra unknown key returns `400 UNKNOWN_FIELDS` when `reject_unknown_fields=true` |
| 7 | `test_mock_recaptcha_bot_token_returns_403` | `recaptcha_token="mock-bot-token"` in `RECAPTCHA_MODE=mock` returns `403 RECAPTCHA_FAILED` with `score == 0.1` without calling DynamoDB |
| 8 | `test_recaptcha_disabled_entity_skips_token_check` | `demo_simple` (`recaptcha.enabled=false`) succeeds with `202` even when `recaptcha_token` is omitted |
| 9 | `test_dynamodb_client_error_returns_500` | Simulated `ProvisionedThroughputExceededException` returns `500 PERSISTENCE_ERROR` |

---

## 7. Terraform Reference (`03-compute` & `04-api`) & Checklist

### 7.1 `03-compute` Lambda Configuration
- Function: `digitalcontent-3032-lmb-{npr,prd}-submits-handler`
- `runtime = "python3.14"`, `architectures = ["arm64"]`, `memory_size = 256`, `timeout = 15`, `reserved_concurrent_executions = 30`.
- Env vars: `SUBMISSIONS_TABLE_NAME`, `RECAPTCHA_MODE = var.recaptcha_mode` (`"mock"` in dev/demo, `"live"` in prod), `SECRETS_MODE = var.secrets_mode` (`"mock"` in dev/demo, `"vault"` in prod), `TTL_DAYS = "30"`.
- IAM Policy (`CustomSecretManagement-${prefix}-sub`): `dynamodb:PutItem` scoped to `arn:aws:dynamodb:${region}:${account_id}:table/digitalcontent-${stage}-3032-storage-submits`, `kms:GenerateDataKey` on regional KMS CMK, CloudWatch Logs scoped to `/aws/lambda/digitalcontent-3032-lmb-${prefix}-submits-handler`.

### 7.2 `04-api` API Gateway HTTP API v2
- `aws_apigatewayv2_api` (`protocol_type = "HTTP"`), CORS enabled for `https://*.nbc.ca` (allowing `Content-Type`, `Origin`, `Referer`, `X-Page-Url`).
- `disable_execute_api_endpoint`: set `false` in `dev` so live team demos can invoke `https://<API_GW_ID>.execute-api.ca-central-1.amazonaws.com/submits` directly; set `true` in `prod` behind the corporate edge / mTLS Regional Custom Domain.
- Route `POST /submits` -> AWS_PROXY integration (`payload_format_version = "2.0"`) invoking `submits-handler`.
- Stage throttling (`throttling_burst_limit`, `throttling_rate_limit`) enabled on `$default`.

### 7.3 Implementation Checklist
- [ ] Create `src/submits_handler/forms_registry.json` with composite `{submit_type}_{submit_subtype}` keys under `entities`.
- [ ] Implement `src/submits_handler/secret_provider.py`, `src/submits_handler/recaptcha_provider.py`, and `src/submits_handler/handler.py`.
- [ ] Configure `RECAPTCHA_MODE="mock"` and `SECRETS_MODE="mock"` in dev Terraform `tfvars` for direct API Gateway demoing.
- [ ] Expose `POST /submits` via API Gateway HTTP API v2 (`payload_format_version = "2.0"`).
- [ ] Implement and run `tests/unit/test_submits_handler.py` (all 9 tests passing).
