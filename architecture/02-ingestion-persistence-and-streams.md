# Part 2: Synchronous Ingestion (`submits-handler`), Two-Plane Secrets, DynamoDB Persistence & Streams

> **Master Blueprint:** [ARCHITECTURE.md](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/ARCHITECTURE.md) | **Interactive Diagram:** [02-ingestion-persistence-and-streams.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/02-ingestion-persistence-and-streams.html)  
> **Deep-Dive Diagrams:** [04-end-to-end-request-sequence.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/04-end-to-end-request-sequence.html) | [05-submission-and-service-state-lifecycle.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/05-submission-and-service-state-lifecycle.html) | [06-declarative-mapping-and-secret-workflow.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/06-declarative-mapping-and-secret-workflow.html)  
> **Phase-2 Backlog:** [POTENTIAL_IMPROVEMENTS.md](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/POTENTIAL_IMPROVEMENTS.md) (`PI-03` Client Idempotency & `PI-04` Sparse GSI)

---

## 1. Executive Summary & Locked Architectural Decisions

Part 2 covers everything immediately behind **API Gateway HTTP API v2**: the synchronous **`submits-handler` Lambda**, its **2-Level Google reCAPTCHA Toggle**, **Lazy Handler-Level Two-Plane Secret Retrieval** (HashiCorp Vault + AWS KMS `plaintext_wo` fallback without `INIT`-phase crash risk), **Clean UTF-8 Form-Agnostic Payload Validation**, **DynamoDB Global Table Persistence (`form-submits`)**, and **DynamoDB Streams (`NEW_AND_OLD_IMAGES`)**.

| Architectural Decision | Locked Specification | Rationale & FinOps / Reliability Impact |
| :--- | :--- | :--- |
| **Compute Sizing (`submits-handler`)** | **`python3.14` on `arm64` (Graviton2)**, `memory_size = 256` MB, `timeout = 15`s, `reserved_concurrent_executions = 30`. | 20% better price/performance on `arm64`; `RC=30` matches API Gateway `Profile B` burst limit (`30`) 1:1. |
| **2-Level Google reCAPTCHA Toggle + `action` & `hostname` Guard** | **Level 1 (Stage Env Var):** `RECAPTCHA_ENABLED = "true" \| "false"`.<br/>**Level 2 (Per-Form Config):** `forms-registry.json` (`"recaptcha_enabled": true \| false`, mandatory `true` in `prod` for external-recipient forms).<br/>**Verification:** Validates `score >= min_score`, `action == expected_action`, and `hostname in allowed_hostnames` with `urllib3.Timeout(connect=1.5, read=2.0)`. | Prevents cross-site / cross-action reCAPTCHA token replay (`F-33`) while allowing QA automation in non-prod. |
| **Lazy Handler-Level Two-Plane Secret Retrieval (Zero `INIT` Crash)** | **Plane 1 (Primary):** Lazy Python handler-level Vault client (`connect=0.5s, read=1.0s` timeout, 5-min in-memory L1 cache; no blocking `VAULT_SECRET_PATH` pre-fetch during Lambda `INIT`).<br/>**Plane 2 (Fallback):** Deploy-time KMS `plaintext_wo` (`aws_kms_ciphertext` with `plaintext_wo_version` & `rotated_at` metadata) stored in `encrypted_secrets.json`. | Eliminates `Extension.Crash` during Lambda `INIT` when corporate Vault is unreachable (`F-25`), guaranteeing seamless handler-level fallback to KMS in `< 1.5s` and zero plaintext in `terraform.tfstate` (`F-14`). |
| **Clean UTF-8 Form-Agnostic Validation & `_`-Key Stripping** | Enforces structural guards (`<= 64 KB`, flat JSON `<= 100` keys, string `<= 4000` chars), strips/rejects reserved `_`-prefixed keys (`_dry_run`), validates `form_type` against `forms-registry.json`, and stores **raw clean UTF-8 strings** (no `html.escape()` at ingress). | Preserves clean customer names (`O'Brien`) for JSON APIs (CCM/Salesforce) while deferring HTML escaping strictly to the SES HTML renderer (`F-19`), and prevents anonymous callers from spoofing `_dry_run: true` (`F-09`). |
| **Unified Flat `form-submits` Schema & Law 25 PII Minimization** | Top-level PK `submission_id (S)`, `status (S)`, `origin_region (S)`, `execution_region (S)`, `services_status (M)`, `payload (M)`, `ttl (N)`. Upon `status = "COMPLETED"`, `stream-processor` executes **`REMOVE payload`**. | Ensures 100% alignment between `PutItem`, ESM `filter_criteria`, and `stream-processor` (`F-01`), while automatically purging raw PII upon delivery completion to satisfy **Québec Law 25** (`F-27`). |
| **Storage FinOps & `NEW_AND_OLD_IMAGES` Transition Stream** | **1.** Consolidated `UpdateItem` in `stream-processor` (`-75%` `MODIFY` events)<br/>**2.** `stream_view_type = "NEW_AND_OLD_IMAGES"` (`$0.00` cost for Lambda ESM & Global Table replication, enabling `OldImage.status != "DR_RETRY"` transition filters)<br/>**3.** **Zero GSI** on `form-submits` (`-50%` Global Table WCU)<br/>**4.** `PITR = true` on Prod `form-submits` only<br/>**5.** `oauth-token-cache` is **Regional-Only** (`PITR = false`). | Saves `$0` stream read cost while preventing `DR_RETRY` self-trigger loops (`F-24`, `F-05`), and cuts Global Table WCU & non-prod backup overhead. |

---

## 2. Synchronous Ingestion Pipeline (`submits-handler`)

### 2.1 Execution Flow & Validation Rules

```mermaid
flowchart TD
    A["API Gateway HTTP API v2\nPOST /submits (Payload v2.0)"] --> B{"1. Structural & Reserved-Key Guard\nBody <= 64 KB | Flat JSON <= 100 keys\nString <= 4000 chars | Reject '_' keys (_dry_run)"}
    B -- "Invalid / >64KB / _dry_run" --> R400["Return HTTP 400 / 413\n(No DynamoDB Write)"]
    B -- "Valid Clean UTF-8" --> C{"2. Lookup form_type\nin forms-registry.json"}
    C -- "Unknown form_type" --> R400
    C -- "Found: target services &\nrecaptcha_enabled" --> D{"3. Evaluate 2-Level reCAPTCHA Toggle\nStage RECAPTCHA_ENABLED == 'true'\nAND form.recaptcha_enabled == true?"}
    
    D -- "No (Non-Prod / Internal Form)" --> G["6. Build Canonical Flat Item\nsubmission_id (UUIDv4), status='PENDING',\norigin_region=AWS_REGION, execution_region=AWS_REGION,\npayload (raw UTF-8), services_status, ttl (+30d)"]
    
    D -- "Yes (Prod External Form)" --> E["4. Lazy Two-Plane Secret Lookup\nPlane 1: Vault HTTPS (0.5s connect / 1.0s read, 5m L1 cache)\nPlane 2 Fallback: KMS Decrypt encrypted_secrets.json\n(+ Emit EMF VaultFallbackActivated=1 [P2])"]
    E --> F{"5. POST google.com/recaptcha/api/siteverify\nTimeout: connect=1.5s, read=2.0s\nCheck: success && score >= min_score\n&& action == expected && hostname in allowed"}
    F -- "Bot / Wrong Action or Hostname" --> R403["Return HTTP 403 Forbidden\n(+ Emit EMF RecaptchaVerificationFailure=1)"]
    F -- "Verified Human" --> G
    
    G --> H["7. DynamoDB PutItem (form-submits)\nConditionExpression: attribute_not_exists(submission_id)"]
    H --> I["Return HTTP 202 Accepted (<50ms)\n{ 'submission_id': '...', 'status': 'PENDING' }"]
```

### 2.2 Declarative Form Registry (`src/submits_handler/forms-registry.json`)

To onboard a new form or toggle reCAPTCHA per form, developers update `forms-registry.json` without modifying `submits-handler` Python code:

```json
{
  "schema_version": "1.0",
  "allowed_hostnames": ["www.nbc.ca", "nbc.ca", "stage.nbc.ca"],
  "forms": {
    "contact_us": {
      "recaptcha_enabled": true,
      "recaptcha_min_score": 0.5,
      "recaptcha_expected_action": "submit_contact_us",
      "services": ["ccm", "ses"]
    },
    "wealth_advisory_inquiry": {
      "recaptcha_enabled": true,
      "recaptcha_min_score": 0.7,
      "recaptcha_expected_action": "submit_wealth_inquiry",
      "services": ["ccm", "ses", "salesforce"]
    },
    "internal_campaign_feedback": {
      "recaptcha_enabled": false,
      "services": ["ses"]
    }
  }
}
```
> **CI Security Rule (`F-19`):** Any form whose downstream `<service>-mappings.json` maps `recipient` / `customer_email` from visitor input **must** have `"recaptcha_enabled": true` in production.

### 2.3 Lazy Handler-Level Two-Plane Secret Retrieval (`src/common/secret_provider.py`)

To guarantee that a corporate HashiCorp Vault outage (`vault.bngf.local`) **never crashes the Lambda `INIT` phase** (`F-25`) and never exposes plaintext secrets in `terraform.tfstate` (`F-14`):
1. **No Blocking `INIT` Pre-Fetch:** `VAULT_SECRET_PATH` pre-fetching is omitted from Lambda `INIT`. Instead, `secret_provider.py` maintains a warm module-level dictionary `_L1_SECRET_CACHE` (5-minute TTL) and queries Vault lazily inside the Python handler using `combined-ca-bundle.pem` (`SSL_CERT_FILE`) with a strict `urllib3.Timeout(connect=0.5, read=1.0)` and `retries=False`.
2. **Instant KMS `plaintext_wo` Fallback:** If Vault returns an error or times out (`> 1.5s`), `secret_provider.py` immediately calls `kms_client.decrypt(CiphertextBlob=..., EncryptionContext={"app_id": "3032", "stage": STAGE})` against the packaged `encrypted_secrets.json` (built at deploy time via Terraform `aws_kms_ciphertext` with write-only `plaintext_wo` and `plaintext_wo_version`), caches the decrypted secret in `_L1_SECRET_CACHE`, and emits CloudWatch EMF metric **`VaultFallbackActivated = 1` (P2 Alert)**.

---

## 3. Canonical DynamoDB Schema (`02-storage`)

### 3.1 Table 1: `form-submits` (`digitalcontent-{stage}-3032-storage-submits`)

All components (`submits-handler`, DynamoDB Stream ESM `filter_criteria`, and `stream-processor`) use a single, unified **flat top-level attribute contract** (`F-01`):

| Attribute | DynamoDB Type | Role & Lifecycle |
| :--- | :--- | :--- |
| **`submission_id`** | `S` (Partition Key) | Server-generated `UUIDv4` (e.g., `"550e8400-e29b-41d4-a716-446655440000"`). |
| **`form_type`** | `S` | Key in `forms-registry.json` (e.g., `"contact_us"`). |
| **`status`** | `S` | Top-level lifecycle state: `"PENDING" \| "DR_RETRY" \| "COMPLETED" \| "PARTIAL_FAILURE" \| "FAILED_PERMANENT"`. |
| **`origin_region`** | `S` | Immutable AWS region where the submission was ingested (`"ca-central-1"` or `"eu-west-1"`). |
| **`execution_region`** | `S` | Active AWS region authorized to execute downstream adapters (`"ca-central-1"` normally; flipped to `"eu-west-1"` on DR failover). |
| **`correlation_id`** | `S` | End-to-end trace ID (`x-correlation-id`). |
| **`created_at`** / **`updated_at`** | `S` | ISO-8601 UTC timestamps (`"2026-04-20T18:30:00Z"`). |
| **`ttl`** | `N` | Unix epoch timestamp (`created_at + 2592000` seconds = **30 days**). |
| **`payload`** | `M` | Raw clean UTF-8 form fields submitted by AEM (`first_name`, `user_email`, `language`, etc.). **Automatically deleted via `REMOVE payload` once `status = "COMPLETED"` (`F-27` Law 25 PII minimization).** |
| **`services_status`** | `M` | Per-service execution state map (`ccm`, `ses`, `salesforce`). |

#### Example Item Written by `submits-handler` (`PutItem` at `T = 0 ms`)

```json
{
  "submission_id": "550e8400-e29b-41d4-a716-446655440000",
  "form_type": "contact_us",
  "status": "PENDING",
  "origin_region": "ca-central-1",
  "execution_region": "ca-central-1",
  "correlation_id": "req-9f8e7d6c-1122",
  "created_at": "2026-04-20T18:30:00Z",
  "updated_at": "2026-04-20T18:30:00Z",
  "ttl": 1779301800,
  "payload": {
    "first_name": "Jean",
    "last_name": "O'Brien",
    "user_email": "jean.obrien@example.com",
    "language": "fr",
    "message": "Bonjour, j'aimerais obtenir plus d'informations."
  },
  "services_status": {
    "ccm": {
      "status": "PENDING",
      "attempts": 0,
      "updated_at": "2026-04-20T18:30:00Z"
    },
    "ses": {
      "status": "PENDING",
      "attempts": 0,
      "updated_at": "2026-04-20T18:30:00Z"
    }
  }
}
```

#### Example Item After `stream-processor` Completion (`UpdateItem` at `T = +420 ms` — Payload Purged for Law 25)

```json
{
  "submission_id": "550e8400-e29b-41d4-a716-446655440000",
  "form_type": "contact_us",
  "status": "COMPLETED",
  "origin_region": "ca-central-1",
  "execution_region": "ca-central-1",
  "correlation_id": "req-9f8e7d6c-1122",
  "created_at": "2026-04-20T18:30:00Z",
  "updated_at": "2026-04-20T18:30:01Z",
  "ttl": 1779301800,
  "services_status": {
    "ccm": {
      "status": "DISPATCH_ACCEPTED",
      "attempts": 1,
      "duration_ms": 380,
      "delivery_id": "ccm-msg-88412",
      "updated_at": "2026-04-20T18:30:01Z"
    },
    "ses": {
      "status": "DISPATCH_ACCEPTED",
      "attempts": 1,
      "duration_ms": 145,
      "delivery_id": "010f0195f3a8-9921-44a1",
      "updated_at": "2026-04-20T18:30:01Z"
    }
  }
}
```

---

### 3.2 Table 2: `oauth-token-cache` (`digitalcontent-{stage}-3032-storage-oauth-cache`)

| Attribute | DynamoDB Type | Purpose |
| :--- | :--- | :--- |
| **`cache_key`** | `S` (Partition Key) | `<provider>#<stage>#<scope>` (e.g., `"okta#prod#default"`, `"salesforce#prod#default"`). |
| **`provider`** | `S` | `"okta"` or `"salesforce"`. |
| **`auth_method`** | `S` | `"client_secret_basic"` or `"private_key_jwt"` (`F-34`). |
| **`access_token`** | `S` | Bearer JWT token (encrypted at rest via regional KMS CMK). |
| **`token_sha256`** | `S` | SHA-256 hex digest of `access_token` (used for stampede-safe `rejected_token_sha256` comparison). |
| **`token_version`** | `N` | Monotonically increasing counter (`1, 2, ...`) used in compare-and-swap updates (`F-11`). |
| **`refresh_lock_until`** | `N` | Short `10s` epoch lease preventing concurrent cold-start Lambdas from hammering the IdP simultaneously (`F-11`). |
| **`issued_at`** / **`expires_at`** | `N` | Token issuance and expiration epoch seconds. |
| **`ttl`** | `N` | `expires_at + 300` (auto-evicted by DynamoDB TTL). |

---

## 4. DynamoDB Streams (`NEW_AND_OLD_IMAGES`) & Multi-Region Loop Prevention

### 4.1 Why `NEW_AND_OLD_IMAGES` Costs `$0.00` Extra and Prevents `DR_RETRY` Loops (`F-05`, `F-24`)
- Per official AWS DynamoDB pricing, **`GetRecords` calls made by AWS Lambda Event Source Mappings (ESM) and by DynamoDB Global Tables replication are 100% free (`$0.00`)**.
- Setting `stream_view_type = "NEW_AND_OLD_IMAGES"` provides both `NewImage` and `OldImage` to the free Lambda ESM filter evaluator, allowing **Pattern 2** to verify that:
  1. `NewImage.status == "DR_RETRY"` **AND** `OldImage.status != "DR_RETRY"` (true state transition — subsequent updates while in `DR_RETRY` never re-trigger `stream-processor`!).
  2. `NewImage.execution_region == "${local.region}"` (regional execution fence — when `eu-west-1` sets `status = "DR_RETRY"` and `execution_region = "eu-west-1"`, the replicated `MODIFY` event arriving in `ca-central-1` is dropped at `$0` cost!).

### 4.2 Exact Zero-Cost ESM `filter_criteria` JSON (`ca-central-1` Primary)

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
