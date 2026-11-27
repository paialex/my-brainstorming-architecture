# 🎤 NBC Digital Content Forms (APP3032) — Comprehensive Architecture Presentation Script

This script is structured topic-by-topic to match the presentation deck at [presentation/nbc-architecture-slides.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/presentation/nbc-architecture-slides.html).

---

## Topic 1: End-to-End High-Level Flow (Slides 1 & 2)
*Slides: `1. End-to-End Form Submission` & `2. End-to-End Form Submission Diagram`*

### 🎙️ Spoken Script:

> "Good morning everyone, and thank you for joining.
>
> As you all know what our architecture looks like today, we are going to do a focused zoom-in to understand with precision which services, with which parameters, and for what specific purposes we are implementing them.
>
> Our primary architectural directive is **clean decoupling**. We want to completely separate the **fast synchronous client ingestion path** from the **asynchronous downstream delivery path**.
>
> Let's walk through the end-to-end journey of a request:
>
> 1. **Client & Edge Routing:**
>    A customer visits National Bank's digital channels and submits a web form. Right before the submit command fires, the frontend calls **Google reCAPTCHA v3 (score-based)** to obtain an assessment token. This token is bundled into the `POST /submits` JSON payload and sent to our host, `informational.apis.nbc.ca`. The request transits through **Akamai** in passthrough mode directly to our **Route 53** private hosted zone, which holds our internal TLS certificate. Route 53 evaluates health checks: under normal operations, **Canada (`ca-central-1`)** is our active primary region. If Canada becomes unhealthy, Route 53 automatically shifts DNS traffic to **Ireland (`eu-west-1`)**.
>
> 2. **Ingress Gateway & Persistence:**
>    In Canada, the request hits **API Gateway HTTP API v2**, which invokes our ingress Lambda: **`submits-handler`**. This function acts as the gatekeeper. It parses the body, validates the fields against a declarative configuration file called **`forms_registry.json`**, calls Google's `siteverify` API to confirm the reCAPTCHA token and score, generates a time-ordered **`UUIDv7`** identifier, and persists the record into our global DynamoDB table—**`submits`**—with an initial status of `PENDING`.
>
> 3. **Asynchronous Stream & Downstream Fan-Out:**
>    The moment the item is written to DynamoDB, it appears on the **DynamoDB Stream**. An AWS **Event Source Mapping (ESM)** filters the stream at zero cost and triggers our thin orchestrator Lambda: **`stream-processor`** (our Redirect Lambda). It reads the stamped **`target_services`** list directly from the DynamoDB record metadata and invokes each configured downstream adapter in parallel—such as **CCM Service**, **SES Service**, **S3 Storage** (archiving payloads with **S3 Metadata** and **`If-None-Match: *`** idempotency), and **Salesforce CRM** (creating CRM tickets via Salesforce's own OAuth).
>    All downstream services that require external authentication lease tokens through our **`Unified Auth Service`** backed by an **`Auth Token Cache DB`** (`auth-token-cache` DynamoDB table), while native AWS targets like SES and S3 Storage authenticate directly via IAM.
>
> Now, looking at **Slide 2 (the Horizontal Architecture Diagram)**, you can see the entire flow from left to right: edge routing on the left, ingress gateway and validation in the center-left, DynamoDB persistence and streams in the center, and multi-service fan-out with unified authentication on the right. Everything is immediately visible on screen."

---

## Topic 2: Submits Handler & Declarative Validation Flow (Slides 3 & 4)
*Slides: `3. Submits Handler Validation Flow` & `4. Submits Handler Validation Diagram`*

### 🎙️ Spoken Script:

> "Let's now zoom in deeper into **`submits-handler`**. Because this Lambda is our entry gate, we need absolute clarity on how it validates requests and protects our database.
>
> In the past, adding a new web form often required modifying code, redeploying Lambdas, and running regression tests. We are replacing that with **`forms_registry.json`**, which gives us a **declarative, configuration-driven model** to manage all submissions.
>
> Here is the exact validation and storage sequence:
>
> 1. **Parse & Ingress Guards:**
>    The handler verifies that the request payload is valid JSON and does not exceed our 64 KB limit.
>
> 2. **Declarative Type & Subtype Lookup:**
>    The payload arrives with two identifiers: **`submit_type`** and **`submit_subtype`**—for example, `contact_us` under `retail_banking` or `wealth_management`. The Lambda looks up this exact combination in `forms_registry.json`. If tomorrow we introduce a specialized form—say, commercial mortgages or wealth onboarding—we simply add an entry to the JSON file without modifying Lambda code.
>
> 3. **Validation & Field Allowlist:**
>    The registry specifies the contract: `required_fields` and allowed `optional_fields`. If the customer omitted required fields or submitted unknown keys, the handler rejects the request immediately.
>
> 4. **reCAPTCHA Score Validation:**
>    The handler calls Google's `siteverify` API. It verifies the score against the threshold configured in the registry (`min_score`, e.g. `0.5` or `0.6`). If Google reports a bot score below our threshold or if the token is invalid, the Lambda immediately returns **`400 Bad Request` or `403 Forbidden`**. This fail-fast gate rejects bot attacks before touching the database.
>
> 5. **Prefixed UUIDv7 Generation:**
>    Once validated, the handler generates a time-ordered **`nbc-<uuidv7>`** identifier. Embedding the `nbc-` prefix and the 48-bit millisecond timestamp ensures natural chronological sorting and seamless log correlation across CloudWatch, X-Ray, and DynamoDB.
>
> 6. **Enhance with Metadata:**
>    Before saving, the handler enriches the record with full operational metadata: `origin_region` (`ca-central-1`), execution timestamps, reCAPTCHA score audit, and HTTP caller details (`origin`, full untrimmed `referer`, `x_page_url`, `client_ip`, and user agent).
>
> 7. **Database Persistence & Response:**
>    The handler saves the UTF-8 record into DynamoDB with `status = PENDING` and a 30-day TTL, then returns `202 Accepted` with the `submission_id` back to the browser.
>
> Looking at **Slide 4 (the Diagram)**, you can trace this clean, linear validation sequence: parse, registry lookup, validation, siteverify, score check, UUID generation, metadata enhancement, and DynamoDB persistence."

---

## Topic 3: Data Contracts & Specifications (Slide 5)
*Slide: `5. Data Contracts: Registry, DynamoDB & Mapping Specs`*

### 🎙️ Spoken Script:

> "Let's examine **Slide 5**, which displays three concrete JSON specifications side-by-side.
>
> *Please note: these are illustrative reference examples created for this architectural walkthrough. In production, exact payload keys and field values may vary depending on business requirements.*
>
> Notice the three contracts:
>
> 1. **Left Box — `src/submits_handler/forms_registry.json`:**
>    This is the declarative registry read at ingress using a flat **`entities`** map keyed by `{submit_type}_{submit_subtype}`:
>    - Under `contact_us_retail_banking`, required fields include `client_email`, name, and message. The reCAPTCHA threshold is `0.5`, and `target_services` are `["ses", "s3_storage"]`.
>    - Under `contact_us_wealth_management`, required fields include `user_email`, phone, and name, the threshold rises to `0.6`, and `target_services` expand to `["ccm", "ses", "salesforce", "s3_storage"]`.
>    `submits-handler` validates against this registry and stamps `metadata.target_services` on the DynamoDB item so downstream processing stays completely decoupled.
>
> 2. **Middle Box — DynamoDB Item (`submits`):**
>    This is what lands in our database. Notice the primary key `submission_id` has our `nbc-` prefix followed by the timestamped `UUIDv7` (`nbc-0195f3a8-7c4b-7000-...`). It records `form_id`, full `metadata` (`target_services`, `recaptcha`, `caller`), the clean `payload`, `origin_region`, and a 30-day DynamoDB TTL. Below the payload is **`services_status`**, tracking confirmations per service including `s3_storage` (`s3_key`).
>
> 3. **Right Box — `s3-storage-mappings.json` (Option A Demo Mapping):**
>    For our team demo, `s3-storage-adapter` owns `s3-storage-mappings.json`, showing how `default_aliases` normalizes `client_email`, `user_email`, or `email` into one canonical `email` field with regex pre-flight validation."

---

## Topic 4: Service Mapping & Event Source Mapping (ESM) Value (Slides 6 & 7)
*Slides: `6. Service Mapping & ESM Value` & `7. Service Mapping & ESM Value Diagram`*

### 🎙️ Spoken Script:

> "On **Slides 6 and 7**, we address field translation and stream processing:
>
> **1. Adapter-Owned Field Mapping (Option A) & Email Normalization:**
> - In incoming customer payloads, the same concept can arrive under different field names: one form sends `email`, another sends `client_email`, and another sends `user_email`.
> - **Option A Responsibility Split:** `stream-processor` stays a thin, fast orchestrator (`ConsistentRead`, parallel dispatch, 1 consolidated `UpdateItem`) while **each downstream adapter owns its own `<service>-mappings.json` and pre-flight regex gate**.
> - **Demo Implementation (`s3-storage-mappings.json`):** For our demo, we implemented `s3-storage-mappings.json`, which normalizes `client_email`, `user_email`, or `email` into a single canonical **`email`** field, validates it via RFC regex before calling S3, archives the SSE-KMS JSON envelope using **`If-None-Match: *`** conditional writes, and populates non-PII headers into an **S3 Metadata Iceberg Journal Table** for live **Athena SQL queries** with zero ETL.
> - **Other Adapters:** **SES** (`ses-mappings.json` via IAM), **CCM** (`ccm-mappings.json` via Okta OAuth), and **Salesforce CRM** (`salesforce-mappings.json` via Salesforce's own OAuth) each follow this exact same adapter-owned pattern.
> - **Packaged with Lambda:** Mapping JSON files live directly in each adapter's Lambda deployment bundle, keeping changes declarative.
>
> **2. Thin Orchestrator Workflow & Partial Failures (Slide 7):**
> - When triggered by the stream, the **Redirect Lambda** (`stream-processor`) first runs a **`ConsistentRead GetItem`** against DynamoDB so that on any retry attempt it skips services already marked `SENT` or `VALIDATION_FAILED` (preventing duplicate emails or duplicate CRM tickets).
> - It dispatches only pending adapters in parallel: **S3 Storage** (live demo mapping & regex check) and **SES** use direct IAM, while **CCM** and **Salesforce** lease OAuth tokens from our **Unified Auth Service**.
> - Inside an adapter, if pre-flight regex validation fails, the adapter returns `PERMANENT_DATA_ERROR` (`VALIDATION_FAILED` in DynamoDB)—no wasteful external API call is made, and it never pollutes the retry loop or DLQ.
> - All adapter outcomes commit back to DynamoDB in **1 consolidated `UpdateItem`** (`payload` stays preserved on partial retries; and in dev/demo stays inspectable via `PURGE_PAYLOAD_ON_COMPLETED=false`, toggled to `true` for Law 25 in prod).
>
> **3. The Value of AWS Lambda Event Source Mapping (ESM) & `stream-dlq`:**
> - In DynamoDB Streams, **every single modification** generates a stream record (`INSERT`, status `MODIFY`, and 30-day TTL `REMOVE`). AWS Lambda ESM provides **`filter_criteria`** directly in the control plane at **zero cost ($0.00)** to pass only local `INSERT PENDING` and `MODIFY DR_RETRY` transitions, cutting invocations by 66%+.
> - Built-in shard resilience: `batch_size = 2`, `parallelization_factor = 5`, `maximum_record_age_in_seconds = 3600` (1 hour cap against 24h stream blocking), `bisect_batch_on_function_error = true`, and `ReportBatchItemFailures`.
> - If a retryable downstream failure (such as CCM HTTP 503) persists after **3 ESM attempts**, ESM sends the **`DDBStreamBatchInfo`** failure pointer to our regional SQS **`stream-dlq`** (14-day retention, KMS encrypted, P2 alert), while the full submission remains safely replayable in DynamoDB for 30 days."

---

## Topic 5: Disaster Recovery (DR) Strategy (Slides 8 & 9)
*Slides: `8. Disaster Recovery (DR) Strategy` & `9. Disaster Recovery Diagram`*

### 🎙️ Spoken Script:

> "Finally, let's examine **Slides 8 and 9**: our Disaster Recovery architecture between **Canada (`ca-central-1`, Primary)** and **Ireland (`eu-west-1`, DR)**.
>
> Our goal is an **Active-Standby topology with zero deployment overhead during an incident**. When an outage occurs, an operations engineer must never have to run `terraform apply` under pressure.
>
> Here are the key mechanisms:
>
> **1. Day-0 Active-Standby Preparation:**
> - **Pre-Warmed API Gateway:** In `04-api`, `enable_api = true` is deployed in both regions. Both gateways and Lambdas are hot and ready.
> - **Global Tables & S3 CRR:** DynamoDB replicates records bidirectionally between Canada and Ireland in under 1 second, while **S3 Bidirectional Cross-Region Replication (CRR)** keeps the SSE-KMS archive buckets synchronized between `ca-central-1` and `eu-west-1`.
> - **Regional ESM Filter:** ESM filters by `origin_region == var.aws_region`, so Ireland ignores Canada's records during peacetime and never double-processes submissions.
>
> **2. Automated Failover to Ireland:**
> - **Traffic Switch:** Route 53 health checks poll `GET /health` on Canada's API Gateway. If 3 consecutive checks fail, traffic shifts to Ireland automatically.
> - **New Ingress in DR:** In Ireland, `submits-handler` receives new requests and stamps them with `origin_region = "eu-west-1"`. Ireland's ESM matches this regional tag and processes submissions immediately.
> - **Stranded Canadian Submissions:** Submissions that were written in Canada as `PENDING` right before the compute plane failed replicate to Ireland via Global Tables. A lightweight DR Reconciler updates their status to **`DR_RETRY`**. Ireland's ESM picks them up and dispatches only services where `status != "SENT"`—and even if S3 receives a duplicate write for a replicated key, `If-None-Match: *` returns `412`, which `s3-storage-adapter` treats as idempotent success.
>
> **3. Controlled Failback to Canada via Step Function:**
> - Returning to Canada is **not an automatic blind switch**—it is a **controlled, manual action**.
> - When Canada's infrastructure recovers, an SRE or operator triggers a **Failback Step Function Workflow**.
> - The Step Function validates that Canada's `GET /health` returns `200 OK` and that both DynamoDB Global Table replication lag and S3 CRR `OperationsPendingReplication` are down to zero.
> - Once verified, the Step Function switches Route 53 DNS back to Canada (`ca-central-1`).
> - Ireland drains any residual in-flight stream items and gracefully returns to passive hot-standby.
>
> Looking at **Slide 9 (the Diagram)**, you can trace peacetime replication, automated failover, and the controlled Step Function failback workflow.
>
> ---
>
> Thank you, everyone. I'll now open the floor for any architectural questions or feedback."

---

## 💡 Quick Presentation Checklist for the Speaker:
1. **Pacing:** Allow 2–3 minutes per topic (~15 minutes total presentation + Q&A).
2. **Keyboard Shortcuts:** Use **`←` / `→`** or **`Space`** to advance slides.
3. **Interactive Diagrams:**
   - On Slides 2, 4, 7, and 9: the diagram fits the screen automatically on load.
   - If you want to zoom into any section: use mouse scroll wheel, trackpad pinch, or the `+` button in the bottom right toolbar.
   - Click any component to reveal its interactive Semantic Passport.
   - Press **`0`** or click **`Reset`** to return to the full fit-to-screen view.
4. **Key Message to Reiterate:** Everything is decoupled, configuration is declarative via `forms_registry.json`, ESM saves 66%+ Lambda cost at $0, and failback is safely orchestrated via a controlled Step Function.