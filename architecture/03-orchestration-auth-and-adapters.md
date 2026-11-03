# Part 3 Specification: Stream Orchestrator (`stream-processor`), Unified OAuth Token Broker & Self-Adapting Service Adapters

> **Master Blueprint:** [ARCHITECTURE.md](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/ARCHITECTURE.md) | **Interactive Diagram:** [03-orchestration-auth-and-adapters.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/03-orchestration-auth-and-adapters.html)  
> **Deep-Dive Diagrams:** [04-end-to-end-request-sequence.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/04-end-to-end-request-sequence.html) | [05-submission-and-service-state-lifecycle.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/05-submission-and-service-state-lifecycle.html) | [06-declarative-mapping-and-secret-workflow.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/06-declarative-mapping-and-secret-workflow.html)  
> **Phase-2 Backlog:** [POTENTIAL_IMPROVEMENTS.md](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/POTENTIAL_IMPROVEMENTS.md) (`PI-01` Cross-Account SES Readiness Gate & Bounce Loop, `PI-04` Sparse GSI)

---

## 1. Asynchronous Stream Orchestration (`stream-processor`)

### 1.1 Lambda Event Source Mapping (ESM) & Zero-Cost Transition Filter (`F-01`, `F-02`, `F-05`, `F-10`, `F-24`)

The `form-submits` DynamoDB Stream (`stream_view_type = "NEW_AND_OLD_IMAGES"`) triggers `stream-processor` via an AWS Lambda Event Source Mapping engineered for timeout safety and zero-cost pre-invocation filtering:

| ESM Parameter | Locked Value | Architectural Rationale |
|---|---|---|
| `event_source_arn` | `aws_dynamodb_table.form_submits.stream_arn` | Reads from the regional `form-submits` stream (`NEW_AND_OLD_IMAGES` — `$0.00` read cost). |
| `starting_position` | `"TRIM_HORIZON"` | Guarantees zero missed records on initial deployment; protected against duplicate sends by always-on `ConsistentRead` (`F-23`). |
| **`batch_size`** | **`2`** *(Reduced from 10 — `F-10`)* | Guarantees that even if 2 records hit the worst-case 20s adapter timeout (`2 × 20s = 40s`), execution stays safely inside `stream-processor`'s `60s` timeout with a 20s safety buffer. |
| `maximum_batching_window_in_seconds` | `1` | Groups bursty submissions over a 1s window while keeping batch size bounded to `<= 2`. |
| `parallelization_factor` | `2` | Allows up to 2 concurrent `stream-processor` executions per DynamoDB shard. |
| `bisect_batch_on_function_error` | `true` | Automatically splits a 2-record batch into single records if an unhandled exception occurs. |
| `maximum_retry_attempts` | `3` | Bounds transient retries (initial attempt + 3 retries = **4 total attempts**) before routing to `stream-dlq`. |
| `maximum_record_age_in_seconds` | `3600` (1 hour) | Prevents stalled shards from blocking fresh traffic; expired records route to `stream-dlq`. |
| **`function_response_types`** | **`["ReportBatchItemFailures"]`** | **Crucial (`F-02`):** Must return `{"itemIdentifier": record["dynamodb"]["SequenceNumber"]}` (never `eventID`). |
| `destination_config.on_failure` | `aws_sqs_queue.stream_dlq.arn` | Captures exhausted stream record metadata in SQS (`stream-dlq`) for replay. |

#### Zero-Cost Transition Filter Criteria (`filter_criteria` — `ca-central-1` Primary)

```json
{
  "Filters": [
    {
      "Pattern": "{\"eventName\": [\"INSERT\"], \"dynamodb\": {\"NewImage\": {\"status\": {\"S\": [\"PENDING\"]}, \"origin_region\": {\"S\": [\"ca-central-1\"]}, \"execution_region\": {\"S\": [\"ca-central-1\"]}}}}"
    },
    {
      "Pattern": "{\"eventName\": [\"MODIFY\"], \"dynamodb\": {\"NewImage\": {\"status\": {\"S\": [\"DR_RETRY\"]}, \"execution_region\": {\"S\": [\"ca-central-1\"]}}, \"OldImage\": {\"status\": {\"S\": [{\"anything-but\": [\"DR_RETRY\"]}]}}}}"
    }
  ]
}
```
*(In `eu-west-1`, `"ca-central-1"` is parameterized to `"eu-west-1"`.)*
- **What gets dropped at $0 cost before `stream-processor` starts:**
  1. All `MODIFY` events caused by `stream-processor` updating `services_status` or `status` (`COMPLETED`, `PARTIAL_FAILURE`, `FAILED_PERMANENT`).
  2. All `MODIFY` events where `status` was *already* `"DR_RETRY"` (`OldImage.status == "DR_RETRY"` — prevents self-trigger loops, `F-24`).
  3. All cross-region `INSERT` or `DR_RETRY` events whose `execution_region` does not match the local region (`F-05`).
  4. All `REMOVE` events from 30-day DynamoDB TTL expiration.

---

### 1.2 `stream-processor` Runtime, Dedicated IAM Role & Hardened Boto3 Client (`F-18`)

| Property | Value |
|---|---|
| **Function Name** | `digitalcontent-3032-lmb-{npr,prd}-stream-processor` |
| **Runtime / Architecture** | `python3.14` on `arm64` (Graviton2) |
| **Memory / Timeout** | `256 MB` / `60 seconds` |
| **IAM Role** | **`Custom-${prefix}-stream-proc`** (Dedicated non-Vault role — fixes As-Is `Risk I2`) |
| **Least-Privilege Permissions** | `dynamodb:GetRecords`, `GetShardIterator`, `DescribeStream`, `ListStreams` on `form-submits/stream/*`; `dynamodb:GetItem`, `UpdateItem` on `form-submits`; `lambda:InvokeFunction` (`RequestResponse`) on `ccm-email-sender`, `ses-email-sender`, and `salesforce-adapter`; `sqs:SendMessage` on `stream-dlq`; `kms:Decrypt`, `GenerateDataKey` on regional CMK. |

#### Hardened Lambda Invoke Client (`total_max_attempts = 1` & `FunctionError` Guard — `F-18`)

By default, `botocore` retries `lambda_client.invoke()` up to 3–5 times on read timeouts or connection resets, which can silently invoke an adapter twice and send duplicate emails. In `stream-processor`, the Lambda client is configured with **strictly 1 attempt** and explicit `FunctionError` inspection:

```python
from botocore.config import Config
import boto3
import json

ADAPTER_INVOKE_CONFIG = Config(
    connect_timeout=2,
    read_timeout=22,  # 20s adapter timeout + 2s overhead
    retries={"mode": "standard", "total_max_attempts": 1},
    max_pool_connections=10,
)
lambda_client = boto3.client("lambda", config=ADAPTER_INVOKE_CONFIG)

def invoke_adapter_safely(function_arn: str, envelope: dict) -> dict:
    try:
        resp = lambda_client.invoke(
            FunctionName=function_arn,
            InvocationType="RequestResponse",
            Payload=json.dumps(envelope).encode("utf-8"),
        )
        raw_payload = resp["Payload"].read().decode("utf-8")
        # CRITICAL (F-18): Lambda returns StatusCode 200 even on unhandled crash/timeout!
        if "FunctionError" in resp:
            return {
                "outcome": "TRANSIENT_ERROR",
                "error_code": f"LambdaFunctionError:{resp['FunctionError']}",
                "last_error": raw_payload[:500],
            }
        return json.loads(raw_payload)
    except Exception as exc:
        return {
            "outcome": "TRANSIENT_ERROR",
            "error_code": type(exc).__name__,
            "last_error": str(exc)[:500],
        }
```

---

### 1.3 Execution Pipeline: Always-On `ConsistentRead`, Parallel Fan-Out, Typed Outcomes & Consolidated `UpdateItem`

For each record in `event["Records"]` (`batch_size = 2`):

1. **Parent Time-Remaining Admission Guard (`F-10`):**
   - Before starting a record, check `if context.get_remaining_time_in_millis() < 25000:`. If insufficient time remains, append `{"itemIdentifier": record["dynamodb"]["SequenceNumber"]}` to `batchItemFailures` and return cleanly so the record is retried in a fresh container without timing out the parent batch.
2. **Always-On Authoritative `ConsistentRead` Idempotency Check (`F-02`, `F-23`):**
   - Execute `table.get_item(Key={"submission_id": submission_id}, ConsistentRead=True)`.
   - *(Cost at 50,000 submissions/month: `50,000 × 0.5 RRU = $0.006/month` — less than 1 cent!)*
   - Filter target services so any service already in `"DISPATCH_ACCEPTED"` or `"PERMANENT_FAILURE"` is **never re-invoked** (even during suffix batch retries or ESM recreation with `TRIM_HORIZON`).
3. **Parallel Fan-Out (`ThreadPoolExecutor(max_workers=3)`):**
   - Invoke all pending services concurrently using `invoke_adapter_safely()` with the Standardized Adapter Envelope (`contract_version: "1.0"`).
4. **Typed Adapter Outcome Classification (`F-20`, `F-16`):**

| Adapter `outcome` | Recorded `services_status.<svc>.status` | Added to `batchItemFailures` (`SequenceNumber`)? | Top-Level Item `status` | Architectural Purpose |
|---|---|---|---|---|
| **`"DISPATCH_ACCEPTED"`** (`HTTP 200`) | `"DISPATCH_ACCEPTED"` | **No** | `"COMPLETED"` (if all succeed) | Downstream API/SES accepted the dispatch (`delivery_id` & `duration_ms` recorded). |
| **`"PERMANENT_DATA_ERROR"`** (Missing required mapped field in `<service>-mappings.json` or invalid email syntax) | `"PERMANENT_FAILURE"` | **No** (Poison Pill bypassed) | `"FAILED_PERMANENT"` (or `"PARTIAL_FAILURE"`) | **Poison Pill Guard:** Unrecoverable data/mapping errors are recorded permanently + emit P2 metric `PermanentServiceFailures = 1` without retrying or blocking the shard. |
| **`"PLATFORM_CONFIG_OR_PAUSED"`** (SES `SendingPausedException` `400`, `MailFromDomainNotVerifiedException` `400`, CloudGuard `403/407`, post-refresh `401`) | `"RETRYABLE_FAILURE"` | **Yes** (`{"itemIdentifier": SequenceNumber}`) | `"PARTIAL_FAILURE"` | **Platform Config Guard (`F-20`):** Prevents temporary SES pauses (`HTTP 400`) or proxy blocks from being misclassified as permanent data errors; emits **P1 metric `PlatformConfigBlock = 1`** and retries. |
| **`"TRANSIENT_ERROR"`** (`429`, `500/502/503/504`, timeout, `FunctionError`) | `"RETRYABLE_FAILURE"` | **Yes** (`{"itemIdentifier": SequenceNumber}`) | `"PARTIAL_FAILURE"` | **Transient Retry:** Retries up to 3 times via ESM; if still failing after 4 total attempts, ESM routes record metadata to `stream-dlq`. |

5. **1 Consolidated $O(1)$ `UpdateItem` + Automatic Law 25 PII Removal (`F-27`):**
   - After all parallel adapter threads complete for the submission, `stream-processor` writes **one single `UpdateItem`**:
     - If all target services are `"DISPATCH_ACCEPTED"`, sets `status = "COMPLETED"`, updates `services_status`, and executes **`REMOVE payload`** — immediately purging raw customer PII from DynamoDB (and its `eu-west-1` replica) while retaining non-PII audit metadata (`submission_id`, `form_type`, timestamps, `delivery_id`, `duration_ms`) for the 30-day TTL window!
     - If any service failed, sets `status = "PARTIAL_FAILURE"` or `"FAILED_PERMANENT"` and retains `payload` so the failed service can be replayed.

---

## 2. Unified OAuth2 Token Broker (`oauth-token-fetcher`)

### 2.1 Architectural Consolidation & Multi-Auth Support (`Opt 5.2B` + `F-34`)

All outbound OAuth2 token exchanges for **Okta (CCM)** and **Salesforce CRM** are handled by **1 Unified Lambda**:

| Property | Value |
|---|---|
| **Function Name** | `digitalcontent-3032-lmb-{npr,prd}-oauth-token-fetcher` |
| **Runtime / Sizing** | `python3.14` on `arm64`, **`128 MB` Memory**, **`10 seconds` Timeout** |
| **IAM Role** | `CustomSecretManagement-${prefix}-oau` (Lazy Vault client + KMS `plaintext_wo` fallback + `dynamodb:GetItem/PutItem/UpdateItem` on `oauth-token-cache`) |
| **Supported Providers & Auth Methods (`F-34`)** | `"provider": "okta" \| "salesforce"`<br/>Supports provider-configured `"auth_method"`:<br/>• **`"client_secret_basic"`** (RFC 6749 `client_id` + `client_secret`)<br/>• **`"private_key_jwt"`** (RFC 7523 `client_assertion` signed with RS256 `rsa_private_key_pem`) |

### 2.2 Two-Tier Caching (`L1` + `L2`), `refresh_lock_until` Lease & `rejected_token_sha256` (`F-11`)

1. **L1 In-Memory Cache (Warm Container):**
   - Stores `_L1_TOKEN_CACHE[cache_key]` (`<provider>#<stage>#<scope>`).
   - Returned in **`< 1 ms` at $0 DynamoDB cost** if `now < expires_at - 120` (2-minute safety buffer) and `force_refresh == False`.
2. **L2 DynamoDB Cache (`oauth-token-cache`):**
   - Queried via `GetItem(Key={"cache_key": cache_key})` (`~5 ms`, `0.5 RCU`) on cold start or L1 expiry.
   - If valid (`now < expires_at - 120`), populates L1 and returns immediately.
3. **Single-Flight Refresh Lease (`refresh_lock_until` + `rejected_token_sha256` — `F-11`):**
   - When an adapter receives HTTP `401 Unauthorized` from CCM or Salesforce, it calls `oauth-token-fetcher` with `force_refresh: true` and `rejected_token_sha256: sha256(failed_token)` (with `connect_timeout=1, read_timeout=10, total_max_attempts=1`).
   - `oauth-token-fetcher` reads L2 (`ConsistentRead=True`):
     - If another Lambda already refreshed the token (`L2.token_sha256 != rejected_token_sha256` and `now < L2.expires_at - 120`), it returns the new L2 token immediately!
     - Otherwise, it acquires a short `10s` lease (`refresh_lock_until = now + 10`) on the `cache_key` row before calling Okta/Salesforce (`connect=1.0s, read=5.0s` via `combined-ca-bundle.pem`).
4. **Compare-and-Swap `PutItem`:**
   - Retrieves credentials via **Lazy Vault (`1.5s` cap)** or **KMS `plaintext_wo` fallback** (`F-25`).
   - Writes the newly minted token to `oauth-token-cache` incrementing `token_version` (`ConditionExpression="attribute_not_exists(cache_key) OR token_version = :expected_version"`).

---

## 3. Self-Adapting Downstream Service Adapters (`ccm-email-sender`, `ses-email-sender`, `salesforce-adapter`)

### 3.1 Option 1: Adapter-Local Declarative Field Mapping Engine (`<service>-mappings.json`)

Different AEM frontend forms name equivalent semantic fields differently (e.g., `Form A` sends `"email"`, `Form B` sends `"user_email"`), while downstream backends require strict canonical field names (CCM expects `"customer_email"`, SES expects `"recipient"`).

To preserve **100% form-agnosticism** in `submits-handler` and `stream-processor`, **each adapter owns its own declarative `<service>-mappings.json` file** and executes a deterministic **4-step normalization pipeline** (`src/common/payload_mapper.py`) with strict precedence (`F-28`):

1. **Step 1 — Fixed System Overrides (`forms.<form_type>.overrides`):** Sets non-overridable system constants (`template_id`, `department_code`, `delivery_mode`).
2. **Step 2 — Explicit Per-Form Field Map (`forms.<form_type>.field_map`):** Maps canonical target field names from an ordered priority list of source field candidates in the raw `payload`.
3. **Step 3 — Global Fallback Aliases (`default_aliases`):** If a canonical field was not populated in Step 2, searches the global semantic alias list (e.g., `language` checks `["language", "lang", "locale"]`).
4. **Step 4 — Fallback Defaults (`forms.<form_type>.defaults`):** **Only if** a target field is still empty after Steps 1–3, applies the fallback default (e.g., `"language": "fr"`). *This guarantees a visitor's submitted `lang: "en"` is never overwritten by a default `"fr"` (`F-28` Bill 96 compliance)!*
5. **Required Field Check (`required_target_fields`):** If any required canonical field is still missing or empty after Steps 1–4, the adapter immediately returns `{"outcome": "PERMANENT_DATA_ERROR", "error_code": "MissingRequiredMappedFields"}` — zero retries, zero DLQ noise.

#### Example: `src/ccm_email_sender/ccm-mappings.json`

```json
{
  "schema_version": "1.0",
  "service": "ccm",
  "required_target_fields": ["customer_email", "template_id", "language"],
  "default_aliases": {
    "customer_email": ["customer_email", "email", "user_email", "contact_email", "courriel"],
    "first_name": ["first_name", "firstName", "prenom", "given_name"],
    "last_name": ["last_name", "lastName", "nom", "family_name"],
    "language": ["language", "lang", "locale"],
    "message": ["message", "comments", "body", "inquiry_text"]
  },
  "forms": {
    "form_a": {
      "overrides": {
        "template_id": "TPL-NBC-FORM-A-001"
      },
      "field_map": {
        "customer_email": ["email"],
        "first_name": ["first_name"],
        "last_name": ["last_name"]
      },
      "defaults": {
        "language": "fr"
      }
    },
    "form_b": {
      "overrides": {
        "template_id": "TPL-NBC-FORM-B-002"
      },
      "field_map": {
        "customer_email": ["user_email"],
        "first_name": ["fname", "first_name"],
        "last_name": ["lname", "last_name"]
      },
      "defaults": {
        "language": "en"
      }
    }
  }
}
```

---

### 3.2 Anti-Phishing SES Template Isolation & Sink-Only HTML Escaping (`F-19`, `src/ses_email_sender/ses-mappings.json`)

To prevent anonymous attackers from using public forms as an **Open Relay / Phishing Amplifier** (sending attacker-controlled `message` text and links to arbitrary victim email addresses signed by NBC's DKIM identity), `ses-email-sender` enforces two strict rules:

1. **Sink-Only HTML Escaping:** Every dynamic string inserted into an HTML email body is escaped via `html.escape(str(val), quote=True)` right inside `ses-email-sender` (keeping raw UTF-8 strings clean in DynamoDB for CCM/Salesforce).
2. **Template Mode Separation (`template_mode` in `ses-mappings.json`):**
   - **`"INTERNAL_STAFF_TABLE"`:** Used **only** when `recipient` is a hardcoded internal bank mailbox (`@bnc.ca` / `@nbc.ca`) in `overrides.recipient`. Renders the full HTML table of all submitted form fields.
   - **`"EXTERNAL_STATIC_CONFIRMATION"`:** Mandatory whenever `recipient` is mapped from visitor input (`email` / `user_email`). Sends a **fixed bilingual bank acknowledgement template** (*"Thank you for contacting National Bank of Canada. Your reference number is `<submission_id>`."*) and **never echoes free-text payload fields (`message`, `comments`, URLs)** to external recipients!

```json
{
  "schema_version": "1.0",
  "service": "ses",
  "required_target_fields": ["recipient", "subject", "template_mode"],
  "default_aliases": {
    "recipient": ["email", "user_email", "recipient", "to_email", "courriel"],
    "first_name": ["first_name", "firstName", "prenom"],
    "language": ["language", "lang", "locale"]
  },
  "forms": {
    "contact_us": {
      "overrides": {
        "template_mode": "INTERNAL_STAFF_TABLE",
        "recipient": "wealth-inquiries-intake@bnc.ca",
        "sender": "sa-3032-support-prod-aem@bnc.ca",
        "subject": "NBC Digital Portal - New Contact Us Submission"
      },
      "field_map": {},
      "defaults": {
        "language": "fr"
      }
    },
    "form_a": {
      "overrides": {
        "template_mode": "EXTERNAL_STATIC_CONFIRMATION",
        "sender": "sa-3032-support-prod-aem@bnc.ca",
        "subject": "National Bank of Canada - Confirmation of Your Request"
      },
      "field_map": {
        "recipient": ["email"]
      },
      "defaults": {
        "language": "fr"
      }
    }
  }
}
```

---

### 3.3 Adapter Performance & QA Optimizations (`Opts 6.1, 6.2, 6.4, 6.5` + `F-09`)

| Opt ID | Feature | Locked Technical Specification |
|---|---|---|
| **Opt 6.1** | **Dual-Auth Cross-Account SES (`SES_AUTH_MODE`)** | Supports `SES_AUTH_MODE = "IAM_ROLE"` (uses Lambda's native execution role `Custom-${prefix}-ses` with `boto3.client("sesv2")`) and `"VAULT_IAM_KEYS"` (fetches static IAM keys via Lazy Vault + KMS fallback). See [`SES_DIRECT_IAM_VERIFICATION_GUIDE.md`](../SES_DIRECT_IAM_VERIFICATION_GUIDE.md) and [`POTENTIAL_IMPROVEMENTS.md` (`PI-01`)](../POTENTIAL_IMPROVEMENTS.md). |
| **Opt 6.2** | **Global `urllib3.PoolManager` Keep-Alive Reuse** | Instantiates a module-level `HTTP_POOL = urllib3.PoolManager(num_pools=10, maxsize=10, cert_reqs="CERT_REQUIRED", ca_certs="/var/task/certs/combined-ca-bundle.pem", timeout=urllib3.Timeout(connect=1.0, read=4.0), retries=False)` outside `lambda_handler`. Saves **`80–150 ms` per warm call**. |
| **Opt 6.4** | **Fail-Fast Adapter Timeout Budget** | Zero `time.sleep()` loops inside adapters and `retries=False` on side-effecting HTTP POSTs (`F-18`). Performs at most 1 reactive `401` token refresh (`force_refresh=True` + `rejected_token_sha256`). |
| **Opt 6.5** | **Non-Prod QA `{"dry_run": true}` Simulation Mode (`F-09`)** | Honored **only** when `STAGE in ("dev", "qa")` and `"dry_run": true` is passed at the top level of a direct QA Lambda invocation (`_dry_run` inside public `payload` is rejected at ingress, `F-09`). Executes the full `<service>-mappings.json` pipeline and auth verification without sending live emails, emitting `DryRunSimulated = 1` instead of production delivery metrics. |

---

## 4. Synchronized Day-0 CloudWatch EMF & Datadog Alert Contract (`F-13`)

All Lambdas emit structured JSON logs with an allowlist of safe metadata fields (never logging raw PII fields or tokens) and **CloudWatch Embedded Metric Format (EMF)** blobs whose namespace, metric names, and dimension tags match `day0-observability/manifests/3032/*/custom_monitors.tf` **1:1**:

- **EMF Namespace:** `NBC.DigitalContent.Forms`
- **EMF Dimensions:** `["env", "targetservice", "formtype"]`

| EMF Metric Name | Emitted By | Unit | Datadog Monitor Query & Severity (`custom_monitors.tf`) |
|---|---|---|---|
| `FormSubmissionReceived` | `submits-handler` | `Count` | Traffic volume & conversion rate tracking on Board 1 |
| `RecaptchaVerificationFailure` | `submits-handler` | `Count` | `sum(last_5m):sum:NBC.DigitalContent.Forms.RecaptchaVerificationFailure{*} > 25` (**P3 Warning**) |
| `VaultFallbackActivated` | `submits-handler`, `oauth-token-fetcher`, `ses-email-sender` | `Count` | `sum(last_5m):sum:NBC.DigitalContent.Forms.VaultFallbackActivated{*} >= 1` (**P2 High Alert** — unified across all docs, `F-13`/`F-25`) |
| `AdapterDispatchAccepted` | `stream-processor` | `Count` | Downstream acceptance SLA tracking per `targetservice` (`ccm`, `ses`, `salesforce`) (`F-16`) |
| `PermanentServiceFailures` | `stream-processor` | `Count` | `sum(last_5m):sum:NBC.DigitalContent.Forms.PermanentServiceFailures{*} by {env,targetservice,formtype} >= 1` (**P2 High Alert** — Poison Pill `PERMANENT_DATA_ERROR`) |
| `PlatformConfigBlock` | `stream-processor` | `Count` | `sum(last_5m):sum:NBC.DigitalContent.Forms.PlatformConfigBlock{*} by {env,targetservice} >= 1` (**P1 Critical Alert** — SES Paused / Proxy 403 / Auth Failure, `F-20`) |
| `RetryableServiceFailures` | `stream-processor` | `Count` | `sum(last_5m):sum:NBC.DigitalContent.Forms.RetryableServiceFailures{*} by {env,targetservice} > 5` (**P2 High Alert** — Downstream `5xx`/`429`) |
| `EndToEndDeliveryLatencyMs` | `stream-processor` | `Milliseconds` | `p95(last_10m) > 5000` ms (**P3 SLA Warning**) |
