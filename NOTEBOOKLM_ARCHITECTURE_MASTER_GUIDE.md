# Enterprise Serverless Form Ingestion & Stream Orchestration Architecture
## Complete Self-Contained Knowledge Base & Architecture Review Board (ARB) Defense Dossier (Modules 1 to 4)

> **How to Use This Document in NotebookLM:**  
> 1. **100% Self-Contained & Anonymized:** You do **NOT** need to upload any other repository files or internal handoff documents. Every technical specification, JSON contract, IAM boundary rule, KMS pattern, DynamoDB schema, ESM filter, error matrix, and FinOps calculation from **Modules 1 through 4** is consolidated directly inside this single file in completely anonymized form.
> 2. **Copy-Paste AWS Documentation URLs:** At the very top of this file (Section 0.1), there is a clean, plain-text block of official AWS Documentation URLs that you can copy and paste directly into NotebookLM (`Add Source -> Website`).
> 3. **Copy-Paste Podcast Prompts:** In Section 0.2 (and at the end of the document), you have the 3 ready-to-paste prompts for generating your 3-part Deep-Dive Audio Podcast in NotebookLM.

---

## 0. Quick Copy-Paste Blocks for NotebookLM

### 0.1 Official AWS Documentation URLs (Copy-Paste Block for NotebookLM "Website" Sources)
Copy the URLs below (all at once or per episode) and paste them into **NotebookLM -> Add Source -> Website**:

```text
https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-mutual-tls.html
https://aws.amazon.com/blogs/compute/automating-mutual-tls-setup-for-amazon-api-gateway/
https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-throttling.html
https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html
https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html
https://docs.aws.amazon.com/lambda/latest/dg/foundation-arch.html
https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/V2globaltables_HowItWorks.html
https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/globaltables_MA_security.html
https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html
https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/on-demand-capacity-mode.html
https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html
https://docs.aws.amazon.com/lambda/latest/dg/with-ddb.html
https://docs.aws.amazon.com/lambda/latest/dg/with-ddb-filtering.html
https://aws.amazon.com/blogs/compute/filtering-event-sources-for-aws-lambda-functions/
https://docs.aws.amazon.com/lambda/latest/dg/services-ddb-batchfailurereporting.html
https://aws.amazon.com/blogs/database/gracefully-handle-failed-aws-lambda-events-from-amazon-dynamodb-streams/
https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Embedded_Metric_Format.html
```

---

### 0.2 Ready-to-Paste Prompts for NotebookLM Audio Overview (3-Episode Series)

#### 🎙️ Prompt for Episode 1 (Modules 1 & 2 — Edge, mTLS, Secrets, reCAPTCHA & Ingestion Validation)
Copy and paste this into **NotebookLM -> Audio Overview -> Customize**:

```text
Create an in-depth, technical architectural deep-dive podcast focusing strictly on Modules 1 and 2 (Edge Ingress, API Gateway HTTP API v2, and the submits-handler Lambda).

Frame the conversation as two Principal Cloud Architects preparing a colleague to defend this design in front of a strict Enterprise Architecture Review Board (ARB) and Security Committee. Walk through every technical detail, parameter, and trade-off:
1. Why we chose Amazon API Gateway HTTP API v2 over REST API v1 or ALB (~70% lower cost at $1.00/M requests, native CORS preflight handling without invoking Lambda, native mTLS, and Payload Format v2.0).
2. How the 2-Hop TLS and Zero-Trust Mutual TLS (mTLS) perimeter works: Browser -> Akamai CDN/WAF -> F5 BIG-IP L4 TLS Pass-Through -> API Gateway Custom Domain. Explain why disabling the default execute-api endpoint (disable_execute_api_endpoint = true) is mandatory, how the S3 truststore.pem (with pinned object version) validates the client certificate, and why an attacker on the internet cannot bypass the WAF.
3. Why our Profile B throttling numbers are aligned: 20 RPS steady-state and 30 burst at API Gateway paired with Reserved Concurrency = 30 on submits-handler (guaranteeing dedicated concurrency while capping blast radius).
4. How our Dual-Path Secret Retrieval works for the Google reCAPTCHA secret: Primary path via the HashiCorp Vault Lambda Extension (localhost:8200 in-memory cache) + Zero-Downtime Fallback via a deploy-time KMS-encrypted environment variable (using Terraform write-only plaintext_wo so secrets never touch Terraform state). Explain how this eliminates Vault as a runtime single point of failure.
5. How the 2-Level reCAPTCHA Toggle works (Level 1 Stage env var RECAPTCHA_ENABLED + Level 2 per-form recaptcha_enabled flag in forms-registry.json) so production or automated QA tests can disable reCAPTCHA per stage or per form without code changes.
6. Why submits-handler performs Minimal Form-Agnostic Validation (<= 64 KB size guard, <= 100 flat keys, XSS escaping, form_type registry check) and stores the raw AEM Form Builder flat JSON in DynamoDB as-is so each downstream Lambda can self-adapt the data independently.
```

#### 🎙️ Prompt for Episode 2 (Module 3 — DynamoDB Global Tables, Streams Internals, FinOps & Zero-GSI DR)
Copy and paste this into **NotebookLM -> Audio Overview -> Customize**:

```text
Create an in-depth, technical architectural deep-dive podcast focusing strictly on Module 3 (Layer 02-storage: Amazon DynamoDB Global Tables, DynamoDB Streams internals, FinOps optimizations, and Zero-GSI Disaster Recovery).

Frame the conversation as two Principal Cloud Architects preparing for a Database, Resilience, and FinOps Committee review. Unpack the exact mechanics under the hood:
1. Table design of form-submits: Partition Key id (UUIDv7), PAY_PER_REQUEST (On-Demand) mode for spiky traffic, 30-day TTL for automatic $0 PII deletion, two-key KMS separation (Multi-Region Key for DynamoDB vs Lambda), and Multi-Region Eventual Consistency (MREC) Global Table replication between ca-central-1 (Primary Active) and eu-west-1 (Standby DR, RPO ~ 1s).
2. How DynamoDB Streams works under the hood: explain the 24-hour shard changelog and the 4 StreamViewType options (KEYS_ONLY, OLD_IMAGE, NEW_IMAGE, NEW_AND_OLD_IMAGES). Explain why switching from NEW_AND_OLD_IMAGES to NEW_IMAGE immediately cuts stream payload size by 50% while keeping full Global Table compatibility.
3. The Global Table Double-Execution Trap (Risk R1): when submits-handler writes an item in ca-central-1, Global Tables replicates that INSERT to eu-west-1 in ~1 second, which fires an INSERT event on eu-west-1's local DynamoDB Stream! Explain how stamping metadata.origin_region and using a zero-cost Lambda ESM filter drops replicated INSERTs in DR so customers never receive duplicate emails.
4. The Disaster Recovery Failover Challenge & Why We Chose Option 3A (Zero-GSI Stream Reconciler): what happens if ca-central-1 writes an item, replicates it to eu-west-1, and crashes BEFORE sending the email? Explain why we rejected a Sparse GSI and table Scan: (a) our enterprise IAM Permissions Boundary blocks dynamodb:Scan and blocks dynamodb:Query on /index/*, and (b) a GSI doubles write costs. Explain how Option 3A uses already-permitted stream APIs (DescribeStream, GetShardIterator, GetRecords) on the 24-hour local replica stream in eu-west-1 to flip stranded items to status = "DR_RETRY", waking up the DR stream-processor via Pattern 2 of the ESM filter.
5. Walk through all 5 FinOps optimizations and their exact math: O(1) Consolidated UpdateItem (-50% to -71.4% Global Table rWRUs), NEW_IMAGE + 1s batching window (-90% burst Lambda calls), Zero-GSI (-100% index write amplification), disabling PITR on token caches and non-prod ($0.22/GB-month saved), and keeping items under the 1 KB WRU billing threshold.
```

#### 🎙️ Prompt for Episode 3 (Module 4 — Stream Processor, ESM Filter, Parallel Fan-Out, 4xx/5xx & DLQ)
Copy and paste this into **NotebookLM -> Audio Overview -> Customize**:

```text
Create an in-depth, technical architectural deep-dive podcast focusing strictly on Module 4 (Layer 03-compute: AWS Lambda Event Source Mapping, stream-processor orchestration, parallel fan-out, idempotency on retries, and error isolation).

Frame the conversation as two Principal Cloud Architects explaining the exact runtime mechanics of stream-processor so the listener can answer any deep technical question from an Architecture Review Board:
1. How the AWS Lambda Event Source Mapping (ESM) works under the hood: explain that the ESM is a free, AWS-managed poller sitting between DynamoDB Streams and our Lambda. Explain where filter_criteria runs (inside the AWS Lambda control plane before Lambda is invoked, costing $0 to drop UpdateItem echoes and 30-day TTL deletes) and how batch_size = 10, maximum_batching_window_in_seconds = 1, and parallelization_factor = 2 act like a smart shuttle bus.
2. Step-by-step execution inside stream-processor when a submission has 3 target services (e.g., ccm, ses, salesforce):
   - How it reads metadata.services and resolves target Lambda ARNs dynamically from SERVICE_REGISTRY_JSON (100% plug-and-play modularity: adding a new service requires zero orchestrator code changes).
   - How it invokes all pending target Lambdas in parallel using Python ThreadPoolExecutor and synchronous RequestResponse, passing the Standardized Submission Envelope with the shared AEM payload.
   - How waiting works (e.g., if SES takes 1s, CCM takes 2s, and Salesforce takes 5s, they run concurrently and stream-processor waits 5s total for the slowest thread).
   - Why ONLY stream-processor writes the final results to DynamoDB via 1 single Consolidated O(1) UpdateItem, while downstream Lambdas stay 100% stateless with zero DynamoDB permissions.
3. The Critical Retry Idempotency Nuance: when ESM retries a failed record via ReportBatchItemFailures, DynamoDB Streams re-delivers the exact same original INSERT snapshot (where all services had processed = false)! Explain how stream-processor performs a fast Consistent GetItem when len(services) > 1 on a retried record so it skips services that already succeeded on Attempt #1 and never sends duplicate emails.
4. Our 3-Tier Error Classification Matrix: why a 400/422 error from a downstream Lambda is a "Poison Pill" (PERMANENT_FAILURE) that must be marked failed=true, retryable=false and NOT returned in batchItemFailures (so it doesn't retry 3 times and stall the shard), whereas a 500/503/timeout is a RETRYABLE_FAILURE that returns the eventID in batchItemFailures.
5. How bisect_batch_on_function_error = true, maximum_retry_attempts = 3, and the single SQS Dead-Letter Queue (stream-dlq on the ESM on_failure destination) isolate failures, why we gave stream-processor its own dedicated IAM role (Risk I2 fix), and how CloudWatch EMF logs generate custom metrics without cloudwatch:PutMetricData.
```

---

## 1. System Context, Enterprise Constraints & Governance Baseline

To understand *why* this architecture is designed the way it is, an architect must first understand the **4 Enterprise Landing Zone & Security Constraints** under which the platform operates:

1. **Strict Multi-Region Active-Passive Topology:**
   * **Primary Region (`ca-central-1`):** Hosts `development`, `staging`, and active `production`.
   * **Disaster Recovery Region (`eu-west-1`):** Hosts `production-dr` in warm standby (DynamoDB Global Table replica continuously synced with `RPO ~ 1s`; Lambda functions and API Gateway deployed and ready to take traffic via DNS/GTM switch).
2. **Mandatory IAM Permissions Boundary (`LambdaExecutionBoundary`):**
   * Every IAM role created for a Lambda function must attach the organization's mandatory `LambdaExecutionBoundary` and use a role name `<= 64` characters.
   * **What is ALLOWED in the Boundary:**
     * `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, `BatchGetItem`, `BatchWriteItem` on `arn:aws:dynamodb:*:*:table/*`.
     * `dynamodb:DescribeStream`, `GetRecords`, `GetShardIterator`, `ListStreams` on `arn:aws:dynamodb:*:*:table/*/stream/*`.
     * `lambda:InvokeFunction`, `InvokeAsync` on `arn:aws:lambda:*:*:function:*`.
     * `sqs:SendMessage`, `ReceiveMessage`, `DeleteMessage`, `GetQueueAttributes` on `arn:aws:sqs:*:*:*`.
     * `kms:Decrypt`, `DescribeKey`, `Encrypt`, `GenerateDataKey*`, `ReEncrypt*` on customer-managed keys.
     * `logs:CreateLogStream`, `PutLogEvents` on `/aws/lambda/*`.
   * **What is BLOCKED by the Boundary (Critical Architectural Drivers!):**
     * **`dynamodb:Scan` is NOT allowed** anywhere.
     * **`dynamodb:Query` on `/index/*` (Global Secondary Indexes) is NOT allowed** (`table/*` in IAM does not match `table/MyTable/index/MyGSI` when scoping index queries unless `/index/*` is explicitly listed).
     * **`cloudwatch:PutMetricData` is NOT allowed** (custom metrics must use CloudWatch Embedded Metric Format — **EMF** — via `logs:PutLogEvents`).
3. **Two-Key AWS KMS Separation:**
   * Each AWS account provisions two distinct Customer-Managed **Multi-Region KMS Keys (MRKs)**:
     * **DynamoDB KMS Key (`mrk_*-com_dynamodb_<region>`):** Encrypts all DynamoDB tables and streams at rest.
     * **Lambda KMS Key (`mrk_*-com_lambda_<region>`):** Encrypts Lambda environment variables, SQS Dead-Letter Queues, and deploy-time secret fallbacks.
4. **Private VPC Execution & Internal CA Trust (`bnc-root-ca-g2.pem`):**
   * All Lambda functions run inside Private Subnets (`shared-1`) on **Python 3.14 (`arm64` Graviton2)** using zero-dependency Python standard library + AWS-provided `boto3`, packaged deterministically via Terraform `archive_file` along with the enterprise internal root CA bundle (`certs/internal-root-ca.pem`) for outbound HTTPS calls through enterprise egress firewalls.

---

## 2. Module 1 Complete Knowledge Base: Edge & Zero-Trust Ingress (`04-api`)

### 2.1 End-to-End Request Path (2-Hop TLS Architecture)

```
[Customer Browser (AEM Form)]
   │  Hop 1: Public HTTPS (TLS 1.2/1.3)
   ▼
[Akamai Edge CDN & WAF]  ──(DDoS Protection, Bot Control, OWASP Top 10)──┐
                                                                         ▼
[Enterprise F5 BIG-IP Proxy] ──(L4 TLS Pass-Through + Injects Client Cert)
   │  Hop 2: Mutual TLS (mTLS) to Regional Custom Domain
   ▼
[Amazon API Gateway HTTP API v2 (Regional Endpoint, TLS 1.2 + S3 Truststore)]
   │  AWS_PROXY (Payload Format v2.0)
   ▼
[submits-handler Lambda (03-compute)]
```

### 2.2 Complete API Gateway HTTP API v2 Specification (`04-api`)

| Component / Setting | Configured Value | Technical Explanation & ARB Justification |
| :--- | :--- | :--- |
| **Gateway Type** | **API Gateway HTTP API (`v2`)** (`aws_apigatewayv2_api`) | **70% cheaper** than REST API v1 (`~$1.00/M` vs `$3.50/M` requests) and ~60% lower gateway latency (`< 10ms`). |
| **Default Endpoint** | `disable_execute_api_endpoint = true` | **Mandatory Security Control:** Disables the public `https://<api_id>.execute-api.<region>.amazonaws.com` URL so attackers cannot bypass the Custom Domain's mTLS enforcement. |
| **Custom Domain & Server Cert** | Regional Custom Domain + **AWS ACM Certificate** | Terminates TLS using a certificate issued by the enterprise PKI and imported into AWS Certificate Manager (`TLS_1_2` minimum security policy). |
| **Mutual TLS (mTLS)** | `mutual_tls_authentication` enabled on Custom Domain | Requires the upstream F5/Akamai edge to present a valid X.509 client certificate during the TLS handshake. Verified against `s3://<truststore-bucket>/truststore.pem` with an explicit **pinned S3 `truststore_version`**. |
| **Truststore S3 Bucket** | Versioned, KMS-encrypted S3 bucket (`block_public_acls = true`) | Pinned S3 object version ensures auditable, atomic CA bundle rotation with instant rollback capability. |
| **Routes Exposed** | `POST /submits` (and `/forms/submit`) + `GET /health` | Only explicit routes exist; there is no `$default` catch-all route. Unmatched paths are rejected at the gateway layer for `$0` Lambda cost. |
| **CORS Configuration** | Handled natively at API Gateway HTTP API | `allow_origins` restricted to approved portal domains (`https://www.example.com`, staging domains); `allow_methods = ["POST", "OPTIONS"]`; `allow_headers = ["content-type", "x-correlation-id", "x-recaptcha-token", "x-datadog-trace-id", "x-datadog-parent-id"]`; `max_age = 3600`. Browser `OPTIONS` preflights never invoke Lambda. |
| **Stage Throttling (`Profile B`)** | `throttling_rate_limit = 20` RPS, `throttling_burst_limit = 30` | Token-bucket rate limiting at the API Gateway stage protects downstream compute and storage from traffic floods (`429 Too Many Requests`). |
| **Lambda Integration** | `AWS_PROXY`, `payload_format_version = "2.0"`, `timeout_milliseconds = 29000` | Delivers structured JSON v2.0 event to `submits-handler`. |

---

## 3. Module 2 Complete Knowledge Base: Synchronous Ingestion, Secrets & Minimal Validation (`03-compute` — `submits-handler`)

### 3.1 Compute & IAM Specification for `submits-handler`

| Attribute | Value | Architectural Rationale |
| :--- | :--- | :--- |
| **Function Name** | `digitalcontent-<stage>-compute-submits-handler` | Standardized naming convention across `development`, `staging`, `production`, and `production-dr`. |
| **Runtime & Architecture** | `python3.14` on **`arm64` (AWS Graviton2)** | Graviton2 delivers **20% lower cost per GB-second** and ~19% better price-performance than `x86_64`. |
| **Memory & Timeout** | `256 MB` memory, `15s` timeout | Typical execution is `< 45ms` when reCAPTCHA is off (or `< 180ms` when calling Google reCAPTCHA). |
| **Reserved Concurrency** | `reserved_concurrent_executions = 30` | Aligned 1:1 with API Gateway's `30` burst limit (`Profile B`). Guarantees 30 dedicated execution environments and caps maximum blast radius. |
| **Dedicated IAM Role** | `CustomSecretManagement-<prefix>-sub` (max 63 chars in `production-dr` $\le 64$ limit) | Least-privilege role: allows `dynamodb:PutItem` **only** on `form-submits`, `kms:Decrypt` on the Lambda and DynamoDB MRKs, and VPC ENI attachment. Cannot invoke other Lambdas or read other tables. |

### 3.2 Two-Level Google reCAPTCHA Toggle Specification
Why do we need a two-level toggle?
* In **`production`**, bot mitigation may already be enforced upstream at the Akamai WAF edge, or certain embedded calculator forms may not render a reCAPTCHA widget.
* In **`development` / `staging`**, automated QA regression suites need to submit test forms without solving CAPTCHAs, while specific forms still need end-to-end reCAPTCHA testing.

**How the 2-Level Toggle Evaluates on Every Request:**
1. **Level 1 — Stage Environment Variable (`RECAPTCHA_ENABLED`):**
   * Set in Terraform per workspace (`"true"` or `"false"`).
   * If `RECAPTCHA_ENABLED == "false"`, reCAPTCHA is **globally bypassed** for that entire environment (`0` secret fetches, `0` outbound calls to Google).
2. **Level 2 — Per-Form Flag in `forms-registry.json` (`"recaptcha_enabled": true | false`):**
   * If `RECAPTCHA_ENABLED == "true"`, `submits-handler` looks up the submitted `form_type` in `forms-registry.json`.
   * If `"recaptcha_enabled": false` for that specific `form_type`, reCAPTCHA is skipped for that form.
   * Only when **both** Level 1 (`RECAPTCHA_ENABLED == "true"`) **and** Level 2 (`form_config.recaptcha_enabled == true`) are active does `submits-handler` require `x-recaptcha-token` (or ` payload.recaptcha_token`) and verify it against `https://www.google.com/recaptcha/api/siteverify` (enforcing `success == true` and `score >= 0.5`).

### 3.3 Dual-Path Secret Retrieval (HashiCorp Vault Extension + KMS Ciphertext Fallback)
When reCAPTCHA verification is active, `submits-handler` needs the reCAPTCHA secret key.
* **Path A — Primary Runtime Path (HashiCorp Vault Lambda Extension `0.13.2`):**
  * The Lambda authenticates to the enterprise HashiCorp Vault cluster via AWS IAM Auth (`VAULT_AUTH_ROLE`, `VAULT_AUTH_PROVIDER`) through the local Vault Lambda Extension proxy (`http://127.0.0.1:8200/v1/...`), caching the secret in memory for the lifetime of the warm execution environment.
* **Path B — Zero-Downtime Fallback Path (Deploy-Time KMS Ciphertext via `plaintext_wo`):**
  * What if HashiCorp Vault experiences a transient outage during a Lambda cold start?
  * At `terraform apply` time, Terraform reads the secret from Vault and encrypts it with the regional **Lambda KMS Multi-Region Key (`mrk_*-com_lambda_<region>`)** using the `aws_kms_ciphertext` resource's write-only `plaintext_wo` attribute (so the plaintext secret is **never written to the Terraform state file**!).
  * The resulting base64 ciphertext is passed to the Lambda in the `RECAPTCHA_SECRET_CIPHERTEXT` environment variable.
  * If the Vault Extension returns a `5xx` error or times out (`> 1.5s`), `submits-handler` automatically calls `boto3.client("kms").decrypt(CiphertextBlob=...)` locally inside AWS (`< 5ms` latency) and caches the decrypted key in memory, emitting a `VaultFallbackUsed = 1` EMF metric. **Result: 100% immunity to external Vault outages.**

### 3.4 Minimal Form-Agnostic Validation & `forms-registry.json` Contract
Because business authors build and modify forms dynamically in **Adobe Experience Manager (AEM) as a Cloud Service — Form Builder**, forms can have arbitrary flat fields (`first_name`, `last_name`, `email`, `telefon`, `context_id`, `consent_a`, `consent_b`, mortgage parameters, etc.), and different forms route to different downstream services.

#### Example Incoming POST Payload from AEM Form Builder:
```json
{
  "form_type": "callback-request",
  "language": "fr",
  "first_name": "Jean",
  "last_name": "Tremblay",
  "email": "jean.tremblay@example.com",
  "telefon": "+15145550199",
  "context_id": "ctx-99281-mortgage",
  "consent_a": true,
  "consent_b": false
}
```

#### Structure of `forms-registry.json` (Packaged with `submits-handler`):
```json
{
  "schema_version": "1.0",
  "defaults": {
    "max_payload_bytes": 65536,
    "max_fields": 100,
    "max_string_length": 4000
  },
  "forms": {
    "callback-request": {
      "enabled": true,
      "recaptcha_enabled": true,
      "services": ["ccm", "ses"]
    },
    "mortgage-affordability-calc": {
      "enabled": true,
      "recaptcha_enabled": false,
      "services": ["ses"]
    },
    "wealth-advisory-lead": {
      "enabled": true,
      "recaptcha_enabled": true,
      "services": ["ccm", "salesforce"]
    }
  }
}
```

#### The 4 Minimal Form-Agnostic Validation Steps in `submits-handler`:
1. **Size & Content-Type Guard:** Body must be valid UTF-8 JSON object (`dict`) and `<= 64 KB` (`65,536` bytes). Otherwise returns `413 Payload Too Large` or `400 Bad Request`.
2. **Flat Structure & Bounds Guard:** Must contain `<= 100` keys; values must be primitives (`str`, `int`, `float`, `bool`, `null`, or flat list of primitives) with string length `<= 4,000` characters. Prevents deeply nested JSON parser CPU exhaustion.
3. **XSS & Control-Character Sanitization:** Strips `\u0000` null bytes, trims whitespace, and HTML-escapes `<`, `>`, `&` in string values before storage.
4. **Form Registry Lookup:** Checks that `payload.get("form_type")` exists in `forms-registry.json` and has `"enabled": true`. (No hardcoded field checks like `context_id`—because each downstream Lambda adapts `payload` on its own!).

---

## 4. Module 3 Complete Knowledge Base: Storage, Global Tables, Streams Internals & FinOps (`02-storage`)

### 4.1 Exact Item Schema Written to `digitalcontent-<stage>-form-submits`
When `submits-handler` passes validation, it generates a time-ordered **UUIDv7** `id` and executes **1 `PutItem`** (`ConditionExpression = "attribute_not_exists(id)"`) into `digitalcontent-<stage>-form-submits`:

```json
{
  "id": "0195f3a8-7c4b-7000-8a12-3f9d2b1c4e5f",
  "created_at": 1775260800123,
  "ttl": 1777852800,
  "form_type": "callback-request",
  "status": "PENDING",
  "payload": {
    "form_type": "callback-request",
    "language": "fr",
    "first_name": "Jean",
    "last_name": "Tremblay",
    "email": "jean.tremblay@example.com",
    "telefon": "+15145550199",
    "context_id": "ctx-99281-mortgage",
    "consent_a": true,
    "consent_b": false
  },
  "metadata": {
    "origin_region": "ca-central-1",
    "updated_at": 1775260800123,
    "trace_context": {
      "correlation_id": "c9f8e7d6-5432-4100-9abc-def012345678",
      "dd_trace_id": "8472910384729103847"
    },
    "services": {
      "ccm": { "processed": false, "failed": false },
      "ses": { "processed": false, "failed": false }
    }
  }
}
```

### 4.2 Why Every Parameter on `form-submits` Was Chosen

| DynamoDB Parameter | Configured Value | Deep-Dive Explanation & Defense |
| :--- | :--- | :--- |
| **`hash_key` (Partition Key)** | `id` (`S` — String, UUIDv7) | High-cardinality key guarantees uniform distribution across DynamoDB storage partitions (zero hot partitions). Time-ordered UUIDv7 embeds creation timestamp in the top 48 bits. |
| **`billing_mode`** | `PAY_PER_REQUEST` (On-Demand) | Web form traffic is bursty and diurnal. On-Demand scales instantly with zero over-provisioning waste and avoids false-positive `ProvisionedThroughputExceeded` alarms. |
| **`ttl` (`enabled = true`)** | Attribute: `ttl` (`created_at + 30 days`) | DynamoDB background sweeper deletes expired items after 30 days **for $0.00** (TTL deletes do not consume Write Request Units), enforcing GDPR/Law-25 data minimization automatically. |
| **`stream_enabled` & `stream_view_type`** | `true` / **`"NEW_IMAGE"`** | **FinOps Optimization #2:** `NEW_IMAGE` writes only the post-modification item snapshot to the stream (instead of `NEW_AND_OLD_IMAGES` which writes both before and after copies). **Halves stream payload size (-50%)** while remaining 100% compatible with DynamoDB Global Tables. |
| **`replica_regions` (Global Table)** | `ca-central-1` (Primary) $\leftrightarrow$ `eu-west-1` (DR) | Enabled in `production` using **Multi-Region Eventual Consistency (MREC)** (`RPO ~ 1s`). Encrypted in each region with its regional replica of the **KMS Multi-Region Key (`mrk_*-com_dynamodb_<region>`)**. |
| **Global Secondary Indexes (GSI)** | **None (`0` GSIs)** | **FinOps Optimization #3 (Option 3A):** Eliminates 100% of GSI write amplification and storage overhead, and complies with the enterprise `LambdaExecutionBoundary` (which forbids querying `/index/*`). |
| **`point_in_time_recovery_enabled` (PITR)** | `true` **only** on `form-submits` in `production`; **`false`** on all cache tables and non-prod stages | **FinOps Optimization #4:** Overrides the internal Terraform module default (`true`), saving `$0.22 per GB-month` on ephemeral OAuth token caches (`okta-token-cache`) and `product-catalog-cache` where data is re-fetched automatically on expiry. |

### 4.3 Deep Dive: The Global Table "Double Execution" Problem (`Risk R1`) & Zero-Cost ESM Filter
When `form-submits` is configured as a Global Table between `ca-central-1` and `eu-west-1`:
1. A customer submits a form in `ca-central-1`. `submits-handler` writes the item (`status = "PENDING"`, `metadata.origin_region = "ca-central-1"`).
2. `ca-central-1`'s local DynamoDB Stream emits an `INSERT` record, triggering `ca-central-1`'s `stream-processor` to send the email.
3. Simultaneously (~1 second later), DynamoDB Global Table replication copies that new item to `eu-west-1`.
4. **The Trap:** When the replica item is written in `eu-west-1`, **`eu-west-1`'s local DynamoDB Stream ALSO emits an `INSERT` event!** Without protection, `eu-west-1`'s `stream-processor` would wake up and send a **second, duplicate email** for every single submission!
5. **Why Filtering Inside Python Code Is Expensive:** If you let `eu-west-1`'s Lambda wake up on every replicated `INSERT` and check `if origin_region != "eu-west-1": return` inside Python, you pay for **100% duplicate Lambda invocations** in DR for every write and update in Primary!
6. **Our Zero-Cost Solution (AWS Lambda Event Source Mapping `filter_criteria`):**
   We attach a declarative JSON `filter_criteria` to the Lambda Event Source Mapping (ESM) in each region (`${local.region}` is `"ca-central-1"` in Primary and `"eu-west-1"` in DR):
   ```json
   {
     "filters": [
       {
         "Pattern": "{\"eventName\":[\"INSERT\"],\"dynamodb\":{\"NewImage\":{\"status\":{\"S\":[\"PENDING\"]},\"metadata\":{\"M\":{\"origin_region\":{\"S\":[\"${local.region}\"]}}}}}}"
       },
       {
         "Pattern": "{\"eventName\":[\"MODIFY\"],\"dynamodb\":{\"NewImage\":{\"status\":{\"S\":[\"DR_RETRY\"]}}}}"
       }
     ]
   }
   ```
   **What this filter drops at the AWS control plane for `$0.00` (before Lambda is ever invoked):**
   * Drops all cross-region replicated `INSERT` events in `eu-west-1` (because `origin_region` is `"ca-central-1"`, not `"eu-west-1"`).
   * Drops all `MODIFY` events produced when `stream-processor` updates `status` to `"COMPLETED"`, `"PARTIAL_FAILURE"`, or `"FAILED_PERMANENT"` (preventing infinite self-triggering loops).
   * Drops all `REMOVE` events produced 30 days later when DynamoDB TTL deletes expired items (preventing morning TTL deletion storms from invoking Lambda).

### 4.4 Deep Dive: Option 3A — Zero-GSI DR Failover Reconciliation via Local Stream `GetRecords`
**The Committee Question:** *"What if `ca-central-1` writes an item (`status = "PENDING"`, `origin_region = "ca-central-1"`), Global Tables replicates it to `eu-west-1`, and 200ms later `ca-central-1` goes down in a regional outage before `stream-processor` in Canada can send the emails? Since the `eu-west-1` ESM filter ignored that `INSERT` (because `origin_region == "ca-central-1"`), how does `eu-west-1` find and process those stranded items without a Global Secondary Index or a table `Scan`?"*

**The Answer (Option 3A — Stream-Backed DR Reconciler):**
1. **Why GSI and `Scan` cannot be used:** The enterprise `LambdaExecutionBoundary` blocks `dynamodb:Scan` and blocks `dynamodb:Query` on `table/*/index/*`. Furthermore, a GSI would charge extra `rWRUs` on 100% of writes year-round just for a rare DR failover event.
2. **What the Boundary ALREADY Allows:** The boundary explicitly permits `dynamodb:DescribeStream`, `dynamodb:GetShardIterator`, and `dynamodb:GetRecords` on `arn:aws:dynamodb:*:*:table/*/stream/*`!
3. **How DynamoDB Streams Retains Everything for 24 Hours:** Even when a Lambda ESM filter ignores a record, the record **still sits inside the local `eu-west-1` DynamoDB Stream shard for 24 hours** (`TRIM_HORIZON`).
4. **How the Reconciler Works on Failover:**
   * When failing over to `eu-west-1`, operators (or an automated failover hook) invoke `stream-processor` in `eu-west-1` once with the administrative payload: `{"action": "DR_RECONCILE_PENDING", "lookback_minutes": 60}`.
   * `stream-processor` calls `DescribeStream` and `GetRecords` on the local `eu-west-1` stream shards over the outage window.
   * For every record where `origin_region == "ca-central-1"` and the item's status in `eu-west-1` is still `"PENDING"` or `"PARTIAL_FAILURE"`, it performs a conditional `UpdateItem` setting `status = "DR_RETRY"`.
   * That `UpdateItem` emits a local `MODIFY` event with `NewImage.status == "DR_RETRY"`, which matches **`Pattern 2`** of the `eu-west-1` ESM filter and immediately triggers normal `stream-processor` fan-out in `eu-west-1` for all remaining `processed == false` services!

### 4.5 Complete Summary of the 5 FinOps Optimizations (With Unit Math)
1. **Opt #1 — Consolidated $O(1)$ State Commits:**
   * *Before:* `1 PutItem` + $S$ separate `UpdateItem` calls (one per downstream service) + `1 final UpdateItem` = $S + 2$ Global Table writes per submission. For 3 services, that was `5` writes (`10 rWRUs` across 2 regions).
   * *After:* `1 PutItem` (by `submits-handler`) + **`1 Consolidated UpdateItem`** (by `stream-processor` after all parallel services return) = **`2` writes total (`4 rWRUs`)**, regardless of whether a form triggers 1, 3, or 10 services!
   * *Savings:* **`-50%` to `-71.4%` reduction in Global Table write costs**, and **`$0.00` marginal DynamoDB write cost** when onboarding new modular services.
2. **Opt #2 — `stream_view_type = "NEW_IMAGE"` + `1s` Batching Window + ESM Filter:**
   * Halves stream record size (`-50%`), batches up to 10 records over a `1s` window (cutting burst `stream-processor` invocations by up to **`90%`**), and filters out `MODIFY` echoes, TTL `REMOVE`s, and cross-region `INSERT`s at `$0`.
3. **Opt #3 — Option 3A Zero-GSI DR Reconciliation:**
   * Saves **`100%` of GSI write amplification and GSI storage costs** while requiring zero IAM boundary modifications.
4. **Opt #4 — Disabling PITR on Ephemeral Caches & Non-Prod:**
   * Sets `point_in_time_recovery_enabled = false` on `okta-token-cache`, `product-catalog-cache`, and non-production tables, saving `$0.22/GB-month`.
5. **Opt #5 — Compact `< 1 KB` Item Schema:**
   * DynamoDB bills Write Request Units (`WRUs` / `rWRUs`) in **1 KB increments**. By keeping `metadata.services` compact (`{"ccm":{"processed":false,"failed":false}}`), typical form submissions stay under `1 KB` (`1 WRU` instead of `2 WRUs`).

---

## 5. Module 4 Complete Knowledge Base: Stream Processor & Modular Fan-Out Orchestration (`03-compute`)

### 5.1 Dedicated IAM Role (`Risk I2` Remediation)
In the initial prototype, `stream-processor` shared the same IAM role as `submits-handler`, which lacked permissions to invoke downstream Lambdas or write to an SQS Dead-Letter Queue.
* We provisioned a dedicated IAM role **`Custom-<prefix>-stream-proc`** (55 characters in `production-dr`, safely below the 64-character AWS IAM limit).
* **Least-Privilege Permissions Granted (All verified against `LambdaExecutionBoundary`):**
  1. `dynamodb:DescribeStream`, `GetRecords`, `GetShardIterator`, `ListStreams` on `form-submits/stream/*`.
  2. `dynamodb:UpdateItem`, `GetItem` on `form-submits` (note: `stream-processor` cannot `DeleteItem` or `PutItem`).
  3. `lambda:InvokeFunction` scoped strictly to the explicit list of downstream adapter Lambda ARNs in `SERVICE_REGISTRY_JSON`.
  4. `sqs:SendMessage` scoped strictly to `digitalcontent-<stage>-stream-dlq`.
  5. `kms:Decrypt`, `GenerateDataKey`, `DescribeKey` on the regional DynamoDB and Lambda KMS MRKs.

### 5.2 Event Source Mapping (ESM) Parameters Explained in Plain Language
The `aws_lambda_event_source_mapping` resource connects the `form-submits` DynamoDB Stream to `stream-processor`:

| ESM Parameter | Configured Value | Plain-Language Explanation & Why It Matters |
| :--- | :--- | :--- |
| **`starting_position`** | `"LATEST"` | Starts reading new submissions arriving on the stream shards. |
| **`batch_size`** | `10` | Maximum number of form submissions packed into a single `stream-processor` invocation (`event["Records"]` array has up to 10 items). |
| **`maximum_batching_window_in_seconds`** | `1` | The ESM "shuttle bus" waits up to **1 second** to gather up to 10 matching records before invoking `stream-processor`. Reduces Lambda invocation count by up to **90%** during traffic bursts while adding at most 1s of background delay. |
| **`parallelization_factor`** | `2` | Allows the ESM to run up to **2 concurrent `stream-processor` instances per DynamoDB Stream shard** (hashing by Partition Key `id` so updates to the same `id` always stay ordered). Doubles throughput per shard. |
| **`function_response_types`** | `["ReportBatchItemFailures"]` | Allows `stream-processor` to tell the ESM *specifically which `eventID`s failed* inside a batch of 10, so the ESM checkpoints the succeeded records and retries **only** the failed ones. |
| **`bisect_batch_on_function_error`** | `true` | Safety net: if the entire `stream-processor` Lambda crashes (e.g., unhandled timeout or OOM) without returning a `batchItemFailures` JSON, the ESM automatically splits the failed batch in half (`10 -> 5 + 5`) and retries each half to isolate the bad record. |
| **`maximum_retry_attempts`** | `3` | If a record fails with a retryable `5xx` error, the ESM retries it at most **3 times** (1 initial attempt + 3 retries = 4 total attempts) before sending it to the SQS DLQ. (Default in AWS is `-1` / infinite, which would block a shard for 24 hours!). |
| **`maximum_record_age_in_seconds`** | `86400` (24h) | Matches DynamoDB Streams' 24-hour retention ceiling. |
| **`destination_config.on_failure`** | `stream-dlq` SQS ARN | When a record exhausts all 3 retry attempts, the ESM automatically writes the failed record's stream pointer metadata to the `digitalcontent-<stage>-stream-dlq` SQS queue. |

### 5.3 Inside `stream-processor`: Runtime Execution Step-by-Step

Let's trace exactly what happens inside `stream-processor` when the ESM delivers a batch of records (`event["Records"]`):

#### Step 1: Loop Over Records & Check the Multi-Service Retry Guard
For each `record` in `event["Records"]`, `stream-processor` extracts the `id`, `form_type`, `payload`, and `metadata` from `record["dynamodb"]["NewImage"]`.
* **Why the Multi-Service Retry Guard (`Consistent GetItem`) is Mandatory:**
  * Suppose Form `id = 123` has two services: `["ccm", "ses"]`.
  * On **Attempt #1**, `ccm` succeeds (`200 OK`) and sends the email to the customer, while `ses` fails with a transient `503 Service Unavailable`.
  * `stream-processor` writes a consolidated `UpdateItem` to DynamoDB saving `ccm.processed = true` and `ses.processed = false, retryable = true` (`status = "PARTIAL_FAILURE"`), and returns `record.eventID` in `batchItemFailures`.
  * On **Attempt #2 (ESM Retry)**, the AWS ESM re-delivers the **exact same original `INSERT` stream record** from the shard—and inside that original `INSERT` snapshot, `ccm.processed` was still `false`!
  * If `stream-processor` trusted the stale `INSERT` snapshot blindly on Attempt #2, it would call `ccm` a second time and send a **duplicate email**!
  * **Our Guard:** Whenever a record has **more than 1 configured service (`len(services) > 1`)** and the stream record age (`now - ApproximateCreationDateTime`) is `> 1.5 seconds` (or `eventName == "MODIFY"` for `DR_RETRY`), `stream-processor` performs a single `GetItem(Key={"id": id}, ConsistentRead=True, ProjectionExpression="metadata.services")` (`0.5 RRU`). It merges the live `metadata.services` state from DynamoDB so it sees `ccm.processed == true` and **only invokes `ses` on Attempt #2**! (For single-service forms, `0` extra reads are needed).

#### Step 2: Plug-and-Play Lookup in `SERVICE_REGISTRY_JSON`
`stream-processor` filters `metadata.services` to find only the services where `processed == false` and `retryable != false`.
It resolves each service key (`"ccm"`, `"ses"`, `"salesforce"`) against its environment variable `SERVICE_REGISTRY_JSON`:
```json
{
  "ccm": "arn:aws:lambda:ca-central-1:111122223333:function:digitalcontent-production-compute-ccm-email-sender",
  "ses": "arn:aws:lambda:ca-central-1:111122223333:function:digitalcontent-production-compute-ses-email-sender",
  "salesforce": "arn:aws:lambda:ca-central-1:111122223333:function:digitalcontent-production-compute-salesforce-adapter"
}
```
* **Modularity Advantage:** `stream-processor` has zero `if/else` code coupled to any specific service. Onboarding a 4th or 5th service in the future is a pure configuration change (`SERVICE_REGISTRY_JSON` + `forms-registry.json`).

#### Step 3: Parallel Synchronous Fan-Out (`ThreadPoolExecutor` + `RequestResponse`)
* `stream-processor` spawns parallel worker threads via `ThreadPoolExecutor(max_workers=5)` and calls `lambda_client.invoke(FunctionName=target_arn, InvocationType="RequestResponse", Payload=...)` for all pending services of that submission simultaneously.
* **Standardized Downstream Envelope v1.0 Passed to Every Service Lambda:**
  ```json
  {
    "schema_version": "1.0",
    "invocation_meta": {
      "event_id": "c9fbe7d0261a5163fcb6940593e41797",
      "target_service": "ccm",
      "attempt_region": "ca-central-1",
      "stream_status": "PENDING"
    },
    "submission": {
      "id": "0195f3a8-7c4b-7000-8a12-3f9d2b1c4e5f",
      "created_at": 1775260800123,
      "form_type": "callback-request",
      "payload": {
        "form_type": "callback-request",
        "language": "fr",
        "first_name": "Jean",
        "last_name": "Tremblay",
        "email": "jean.tremblay@example.com",
        "telefon": "+15145550199",
        "context_id": "ctx-99281-mortgage",
        "consent_a": true,
        "consent_b": false
      },
      "metadata": {
        "origin_region": "ca-central-1",
        "trace_context": {
          "correlation_id": "c9f8e7d6-5432-4100-9abc-def012345678",
          "dd_trace_id": "8472910384729103847"
        }
      }
    }
  }
  ```
* **How Parallel Waiting Works:**
  Each downstream Lambda executes independently and adapts `submission.payload` to its own needs. `stream-processor` waits for all parallel futures for that record to complete (`total_wait = max(t_service_1, t_service_2, ...)`).

#### Step 4: 3-Tier Response Classification (Poison-Pill `4xx` vs Retryable `5xx`)
When each downstream Lambda returns its synchronous `RequestResponse` payload, `stream-processor` classifies it:
1. **`SUCCESS` (`statusCode` in `[200, 201, 202]` and no `FunctionError`):**
   * Service state in memory becomes: `{"processed": true, "failed": false, "updated_at": now}`.
2. **`PERMANENT_FAILURE` / Poison Pill (`statusCode` in `[400, 404, 422]` and no `FunctionError`):**
   * Example: An AEM form author forgot to include an email field required by a specific template, so the downstream adapter returns `{"statusCode": 400, "body": "Missing required field: email"}`.
   * Service state becomes: `{"processed": false, "failed": true, "retryable": false, "error_code": "HTTP_400", "updated_at": now}`.
   * **Crucial Rule:** `stream-processor` does **NOT** add `record.eventID` to `batchItemFailures`! Why? Because retrying a missing field 3 times will fail 100% of the time, waste Lambda invocations, delay the shard, and push a data-authoring bug into the infrastructure DLQ. Instead, it emits a `PermanentServiceFailures = 1` CloudWatch EMF metric to alert developers immediately.
3. **`RETRYABLE_FAILURE` (`FunctionError` present, `statusCode >= 500` or `429`, or SDK timeout/exception):**
   * Example: Downstream bank CCM gateway or SES experiences a temporary `503` network blip.
   * Service state becomes: `{"processed": false, "failed": true, "retryable": true, "error_code": "RETRYABLE_503", "updated_at": now}`.
   * `stream-processor` appends `{"itemIdentifier": record["eventID"]}` to `batchItemFailures` so the ESM retries this record.

#### Step 5: Single Consolidated $O(1)$ `UpdateItem` Commit
**Only `stream-processor` writes to DynamoDB** (downstream Lambdas never touch `form-submits`). Once all parallel services for the record finish:
* Top-level `status` is set to:
  * `"COMPLETED"` if all services have `processed == true`.
  * `"PARTIAL_FAILURE"` if any service has `retryable == true` (pending ESM retry).
  * `"FAILED_PERMANENT"` if no service has `retryable == true`, but at least one has `failed == true, retryable == false`.
* `stream-processor` executes **1 single `UpdateItem`** saving the updated `metadata.services` map and top-level `status`.

#### Step 6: Exhausted Retries & SQS Dead-Letter Queue (`stream-dlq`)
* If a record has a `RETRYABLE_FAILURE` (`5xx`) and fails all **3 ESM retry attempts**, the **AWS ESM service itself** (via `destination_config.on_failure`) sends a JSON failure message to the SQS queue **`digitalcontent-<stage>-stream-dlq`** (14-day retention, KMS encrypted).
* Note: Downstream Lambdas (`ccm-email-sender`, `ses-email-sender`) do **not** have individual DLQs—`stream-dlq` is the single centralized DLQ for the entire fan-out pipeline.
* Because the full submission payload and per-service progress (`metadata.services`) remain stored in `form-submits` (`status = "PARTIAL_FAILURE"`), replaying from `stream-dlq` after the downstream outage resolves simply flips the item's status to `"DR_RETRY"`, which re-runs **only** the failed service(s)!

### 5.4 Observability & CloudWatch EMF Metrics (Bypassing `PutMetricData` Boundary Restriction)
Because `cloudwatch:PutMetricData` is blocked by the enterprise `LambdaExecutionBoundary`, both `submits-handler` and `stream-processor` emit structured **CloudWatch Embedded Metric Format (EMF)** JSON logs to `stdout` (which requires only `logs:PutLogEvents`):
* **Custom EMF Metrics Emitted (`Namespace: DigitalContent/Forms`):**
  * `SubmissionsReceived`, `ValidationFailures`, `RecaptchaFailures`, `VaultFallbackUsed` (from `submits-handler`)
  * `RecordsProcessed`, `DownstreamInvokeLatencyMs` (by `TargetService`), `DownstreamSuccessCount`, `PermanentServiceFailures` (`4xx`), `RetryableServiceFailures` (`5xx`), and `DrReconciledRecords` (from `stream-processor`).
* **Day-0 Infrastructure Alarms:**
  * `aws_lambda_iterator_age` on `stream-processor` (detects if stream shard processing falls behind).
  * `aws.sqs.approximate_number_of_messages_visible > 0` on `stream-dlq` (P1 alert when any record exhausts all 3 ESM retries).
  * **Important Day-0 Trap Avoided:** Never enable `read_capacity_utilization` or `write_capacity_utilization` alarms on `PAY_PER_REQUEST` (On-Demand) DynamoDB tables, as On-Demand tables have no provisioned ceiling and cause false-positive `NO DATA` alerts.
