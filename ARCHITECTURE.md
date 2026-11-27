# NBC Digital Content Form Submission & Delivery Platform — Master Architecture (`AppID 3032`)

> **Repository Target:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`
> **Application ID:** `3032` (`digitalcontent`)
> **AWS Accounts:** Non-Prod `205785239932` (`dev`, `qa`, `stage` in `ca-central-1`) | Prod `624221753672` (`production` in `ca-central-1` Primary & `production-dr` in `eu-west-1` DR)
> **Interactive Presentation & Visual Architecture Suite:**
> - **Executive 12-Slide Presentation Deck:** [`presentation/nbc-architecture-slides.html`](./presentation/nbc-architecture-slides.html)
> - **Comprehensive Speaker Script:** [`presentation/SPEAKER_SCRIPT.md`](./presentation/SPEAKER_SCRIPT.md)
> - **Diagram 1 — End-to-End Architecture:** [`presentation/diagrams/01-high-level-architecture.html`](./presentation/diagrams/01-high-level-architecture.html)
> - **Diagram 2 — Submits Handler Validation Flow:** [`presentation/diagrams/02-submits-handler-validation-flow.html`](./presentation/diagrams/02-submits-handler-validation-flow.html)
> - **Diagram 3 — Service Mapping, Auth & ESM Fan-Out:** [`presentation/diagrams/03-service-mapping-and-validation-flow.html`](./presentation/diagrams/03-service-mapping-and-validation-flow.html)
> - **Diagram 4 — Disaster Recovery & Step Function Failback:** [`presentation/diagrams/04-dr-failover-and-failback.html`](./presentation/diagrams/04-dr-failover-and-failback.html)

---

## 1. Executive Summary & Architectural Vision

The **NBC Digital Content Form Submission Platform (`AppID 3032`)** is a multi-region, event-driven serverless backend on AWS that receives customer form submissions (`POST /submits`) from digital channels on `nbc.ca`, validates and persists them in `< 50 ms` (`HTTP 202 Accepted`), and asynchronously orchestrates downstream deliveries to:
1. **NBC Enterprise CCM (Customer Communication Management)** via Okta OAuth2.
2. **Central AWS SES (`Account 6400`)** for customer email confirmations (IAM auth).
3. **Salesforce CRM (`salesforce`)** for lead creation and case management via Salesforce's own OAuth2.
4. **S3 Storage (`s3-storage-adapter`)** for durable SSE-KMS JSON archival with **S3 Metadata (Iceberg Journal Table)**, **Conditional Writes (`If-None-Match: *`)**, and **Bidirectional Cross-Region Replication (`ca-central-1` <-> `eu-west-1`)** (pure IAM auth).

OAuth-protected downstream services lease tokens through a centralized **Unified Auth Service** backed by an **Auth Token Cache DynamoDB table**.

### Core Architecture Artifacts

| Artifact | Scope | Link |
|---|---|---|
| **Submits Handler Spec** | Agent-ready ingress specification (`submits-handler`, `forms_registry.json` `entities` map, mock Vault/reCAPTCHA modes, full raw HTTP caller metadata, UUIDv7, DynamoDB persistence) | [`specs/submits-handler-spec.md`](./specs/submits-handler-spec.md) |
| **DynamoDB Submits Table Spec** | `form-submits` Terraform blueprint (`02-storage/dynamodb_submits.tf`), `PAY_PER_REQUEST`, Zero-GSI (~100/day, ~1k-2k/mo), `NEW_AND_OLD_IMAGES`, Global Table DR & item lifecycle | [`specs/dynamodb-submits-table-spec.md`](./specs/dynamodb-submits-table-spec.md) |
| **Stream Processor & ESM Spec** | DynamoDB Stream ESM (`$0` filters, `batch_size=2`, `pf=5`, `max_age=1h`, `ReportBatchItemFailures`), `ConsistentRead` guard, parallel fan-out, consolidated `UpdateItem` | [`specs/stream-processor-and-esm-spec.md`](./specs/stream-processor-and-esm-spec.md) |
| **SQS Stream DLQ Spec** | `stream-dlq` Terraform blueprint in `02-storage`, `DDBStreamBatchInfo` failure payload vs 30-day table replayability, alarms & replay runbook | [`specs/sqs-stream-dlq-spec.md`](./specs/sqs-stream-dlq-spec.md) |
| **S3 Storage Service Spec** | Agent-ready implementation specification (`s3-storage-adapter`, unified `s3-storage-mappings.json` email alias normalization, S3 Metadata Journal Table, Conditional Writes, Bidirectional CRR) | [`specs/s3-storage-service-spec.md`](./specs/s3-storage-service-spec.md) |
| **Architecture Presentation** | Executive 12-slide deck (Frontend AEM, Backend AWS, 3-Scenario Live Demo, DR) with embedded interactive diagrams & fullscreen support | [`presentation/nbc-architecture-slides.html`](./presentation/nbc-architecture-slides.html) |
| **Speaker Presentation Script** | Comprehensive topic-by-topic English spoken narrative matching every slide | [`presentation/SPEAKER_SCRIPT.md`](./presentation/SPEAKER_SCRIPT.md) |
| **End-to-End Diagram** | Full system landscape: Edge, Ingress, DynamoDB, Streams, Unified Auth, Downstream Fan-out | [`presentation/diagrams/01-high-level-architecture.html`](./presentation/diagrams/01-high-level-architecture.html) |
| **Submits Handler Flow** | Declarative validation: `forms_registry.json`, reCAPTCHA score check, UUIDv7 generation, metadata enrichment | [`presentation/diagrams/02-submits-handler-validation-flow.html`](./presentation/diagrams/02-submits-handler-validation-flow.html) |
| **Service Mapping & ESM** | Redirect Lambda, `<service>-mappings.json`, regex pre-flight validation, zero-cost ($0) ESM stream filter | [`presentation/diagrams/03-service-mapping-and-validation-flow.html`](./presentation/diagrams/03-service-mapping-and-validation-flow.html) |
| **Disaster Recovery** | Active-Standby Canada/Ireland, Route 53 health failover, Global Tables, controlled Step Function failback | [`presentation/diagrams/04-dr-failover-and-failback.html`](./presentation/diagrams/04-dr-failover-and-failback.html) |

---

## 2. End-to-End Request & Asynchronous Delivery Flow

```mermaid
flowchart LR
    subgraph Edge["1. Public & Corporate Edge (Part 1)"]
        Browser["Visitor Browser\n(nbc.ca AEM Form)"] -->|"HTTPS POST\ninformational*.apis.nbc.ca"| Akamai["Akamai Edge CDN & WAF\n(Terminates Hop 1 TLS)"]
        Akamai -->|"Hop 2 mTLS Client Cert\nSNI: *.bngf.local"| F5["Corporate F5 BIG-IP\n(L4 TCP/SSL Pass-Through)"]
    end

    subgraph Ingress["2. AWS Ingress & Sync Ingestion (Parts 1 & 2)"]
        F5 -->|"Private Route 53\napis*.3032.*.aws.bngf.local"| APIGW["API Gateway HTTP API v2\n(mTLS + S3 truststore.pem)"]
        APIGW -->|"Payload 2.0\nPOST /submits"| Submits["submits-handler Lambda\n(256 MB, arm64, RC=30)"]
        Submits -.->|"Lazy 1.5s Vault :8200\nor KMS plaintext_wo"| Secrets["Two-Plane Secrets\n(Vault + KMS Fallback)"]
        Submits -.->|"If Enabled: siteverify\n(action+hostname, 2s)"| Recaptcha["Google reCAPTCHA\n(via CloudGuard)"]
        Submits -->|"PutItem (<50ms)\nClean UTF-8 Payload"| DDB[("form-submits\nDynamoDB Global Table")]
    end

    subgraph Async["3. Async Stream Orchestration & Adapters (Part 3)"]
        DDB -->|"NEW_AND_OLD_IMAGES Stream\nESM Filter (batch_size=2)"| StreamProc["stream-processor Lambda\n(Always ConsistentRead + Parallel Fan-Out)"]
        StreamProc -.->|"Exhausted Retryable\n(After 3 Retries)"| DLQ[["stream-dlq\n(SQS Queue)"]]
        StreamProc -->|"Invoke (max_attempts=1)\n+ FunctionError Check"| CCM["ccm-email-sender\n(ccm-mappings.json)"]
        StreamProc -->|"Invoke (max_attempts=1)\n+ FunctionError Check"| SES["ses-email-sender\n(ses-mappings.json)"]
        StreamProc -->|"Invoke (max_attempts=1)\n+ IAM Auth"| S3Adapter["s3-storage-adapter\n(s3-storage-mappings.json)"]
        S3Adapter -->|"PutObject (If-None-Match: *)\nSSE-KMS + Metadata"| S3Archive[("s3-submits-archive\nS3 Metadata + CRR")]
        StreamProc -.->|"Optional Flag"| SF["salesforce-adapter\n(salesforce-mappings.json)"]
        CCM & SF -->|"Get Token (L1 RAM / L2 DDB)\nrefresh_lock_until Lease"| OAuth["oauth-token-fetcher\n(provider: okta | salesforce)"]
        OAuth <-->|"PK: cache_key"| TokenCache[("oauth-token-cache\nRegional DDB")]
        StreamProc -->|"1 Consolidated UpdateItem\n(REMOVE payload on COMPLETED)"| DDB
    end
```

---

## 3. Complete Resource & IAM Role Inventory

### 3.1 Compute Layer (`03-compute` — 6 Active Lambdas + 1 Modular Lambda)

All Lambda functions run on **`python3.14` (`arm64` / AWS Graviton2)** inside the `shared-1` Private VPC subnets (`var.regional_network_config[local.region].subnet_ids`), bound to the regional Security Group (`digitalcontent-3032-sgr-{npr,prd}-lambda`), and use a packaged **`combined-ca-bundle.pem` (`certifi` + `bnc-root-ca-g2.pem`)** via `SSL_CERT_FILE` and `AWS_CA_BUNDLE`:

| # | Function Name (`digitalcontent-3032-lmb-...`) | Memory / Timeout | Concurrency | IAM Role (`permissions-as-code`) | Core Responsibility |
|---|---|---|---|---|---|
| 1 | **`{npr,prd}-submits-handler`** | `256 MB` / `15s` | Reserved = `30` | `CustomSecretManagement-${prefix}-sub` | Validates `<= 64 KB` payload, strips `_`-prefixed reserved keys, runs 2-level reCAPTCHA (`action` + `hostname`), writes clean UTF-8 item to `form-submits`, returns `HTTP 202` + `submission_id`. |
| 2 | **`{npr,prd}-stream-processor`** | `256 MB` / `60s` | Unreserved (ESM `batch=2`, `pf=5`, `max_age=1h`) | `Custom-${prefix}-stream-proc` *(Dedicated non-Vault role)* | Thin orchestrator: runs `ConsistentRead GetItem`, invokes pending adapters in parallel (`total_max_attempts=1`, checks `FunctionError`), classifies typed outcomes, writes **1 Consolidated `UpdateItem`** (`PURGE_PAYLOAD_ON_COMPLETED=false` in dev/demo; `true` in prod). See [`specs/stream-processor-and-esm-spec.md`](./specs/stream-processor-and-esm-spec.md). |
| 3 | **`{npr,prd}-oauth-token-fetcher`** | `128 MB` / `10s` | Unreserved | `CustomSecretManagement-${prefix}-oau` | Unified OAuth2 Token Broker (`"provider": "okta" \| "salesforce"`, `auth_method: "client_secret_basic" \| "private_key_jwt"`) with L1 RAM + L2 `oauth-token-cache` (`refresh_lock_until` lease) and `{"verify": true}` mode. |
| 4 | **`{npr,prd}-ccm-email-sender`** | `128 MB` / `20s` | Unreserved | `Custom-${prefix}-ccm` | Maps form fields via `ccm-mappings.json` (`overrides -> field_map -> default_aliases -> defaults`), fetches Okta token, dispatches to NBC CCM API via global `urllib3` Keep-Alive pool. |
| 5 | **`{npr,prd}-ses-email-sender`** | `128 MB` / `20s` | Unreserved | `Custom-${prefix}-ses` (or `CustomSecretManagement-${prefix}-ses`) | Maps form fields via `ses-mappings.json`, applies `html.escape()` at sink, enforces static template for external recipients (anti-phishing), sends via Central SES (`6400`). |
| 6 | **`{npr,prd}-s3-storage-adapter`** | `128 MB` / `20s` | Unreserved (`enable_s3_storage_adapter = true`) | `Custom-${prefix}-s3-storage` | Maps form fields & runs pre-flight regex validation via `s3-storage-mappings.json`; writes Hive-partitioned SSE-KMS JSON to `s3-submits-archive` with `If-None-Match: *` idempotency and non-PII `x-amz-meta-*` headers. See [`specs/s3-storage-service-spec.md`](./specs/s3-storage-service-spec.md). |
| 7 | **`{npr,prd}-salesforce-adapter`** *(Modular)* | `128 MB` / `20s` | Disabled by default (`enable_salesforce_adapter = false`) | `Custom-${prefix}-sf` | Maps form fields via `salesforce-mappings.json`, fetches Salesforce token from `oauth-token-fetcher`, creates CRM Lead/Case. |

---

### 3.2 Storage & Messaging Layer (`02-storage`)

| Resource | Physical Name | Type & Scope | Key Configuration |
|---|---|---|---|
| **`form-submits` Table** | `digitalcontent-{stage}-3032-storage-submits` | DynamoDB Global Table (`ca-central-1` $\leftrightarrow$ `eu-west-1` in Prod) | PK: `submission_id (S)` \| **Zero GSI** (~100/day, ~1k-2k/mo) \| **1 ESM reader/shard/region** \| `PAY_PER_REQUEST` \| `ttl` (30 days) \| `REMOVE payload` configurable (`false` dev/demo, `true` prod) \| `stream_view_type = "NEW_AND_OLD_IMAGES"` \| `PITR = true` in Prod only \| KMS CMK encrypted. See [`specs/dynamodb-submits-table-spec.md`](./specs/dynamodb-submits-table-spec.md). |
| **`oauth-token-cache` Table** | `digitalcontent-{stage}-3032-storage-oauth-cache` | DynamoDB Regional Table (No cross-region replica) | PK: `cache_key (S)` (`<provider>#<stage>#<scope>`) \| `PAY_PER_REQUEST` \| `ttl` \| `refresh_lock_until (N)` & `token_version (N)` \| `PITR = false` \| KMS CMK encrypted. |
| **`s3-submits-archive` Bucket** | `digitalcontent-{stage}-3032-storage-submits-archive-{region}` | S3 General Purpose (`ca-central-1` $\leftrightarrow$ `eu-west-1` Bidirectional CRR in Prod) | Versioning enabled \| SSE-KMS Multi-Region CMK + S3 Bucket Keys \| Public Access Blocked \| `BucketOwnerEnforced` \| **S3 Metadata Journal Table** (Iceberg, 30-day expiration) \| 30-day Lifecycle expiration. |
| **`stream-dlq` Queue** | `digitalcontent-3032-sqs-{npr,prd}-stream-dlq` | Amazon SQS Standard Queue (Regional, `02-storage`) | `message_retention_seconds = 1209600` (14 days) \| Long polling `20s` \| KMS CMK encrypted \| Target of `stream-processor` ESM `on_failure` after 3 retries / 1h record age (`DDBStreamBatchInfo`). See [`specs/sqs-stream-dlq-spec.md`](./specs/sqs-stream-dlq-spec.md). |

---

## 4. Environment, Account & Endpoint Matrix

| Stage | AWS Account | Region(s) | Public Akamai Hostname | Internal Route 53 Custom Domain (`04-api`) | reCAPTCHA Default (`RECAPTCHA_ENABLED`) |
|---|---|---|---|---|---|
| **`dev`** | `205785239932` | `ca-central-1` | `informational-dev.apis.nbc.ca` | `apis-dev.3032.npr.aws.bngf.local` | `"false"` (Bypassed for automated dev tests) |
| **`qa`** | `205785239932` | `ca-central-1` | `informational-qa.apis.nbc.ca` | `apis-qa.3032.npr.aws.bngf.local` | `"false"` (Or `"true"` with Google test keys) |
| **`stage`** | `205785239932` | `ca-central-1` | `informational-stage.apis.nbc.ca` | `apis-stage.3032.npr.aws.bngf.local` | `"true"` (Governed per-form by `forms_registry.json`) |
| **`production`** | `624221753672` | `ca-central-1` (Primary) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` | `"true"` (**Mandatory** for external-recipient forms) |
| **`production-dr`** | `624221753672` | `eu-west-1` (DR) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` | `"true"` (**Mandatory** for external-recipient forms) |

---

## 5. Terraform Repository Layout (4 Decoupled Layers)

```text
digitalcontent-aws-infrastructure/
├── terraform/
│   ├── 01-foundation/      # KMS Multi-Region Keys, S3 mTLS Truststore Bucket, ACM Certs, Regional Network Lookups
|   ├── 02-storage/         # dynamodb_submits.tf (Global Table), oauth-token-cache, sqs_dlq.tf (SQS stream-dlq), s3_archive.tf (Metadata + CRR)
│   ├── 03-compute/         # 6 Active Lambdas + 1 Modular (arm64, combined-ca-bundle.pem), KMS plaintext_wo Secrets, esm.tf (Transition Filter + DLQ)
│   └── 04-api/             # API Gateway HTTP API v2, Custom Domain mTLS, Native CORS, Profile B Stage Throttling
├── src/
│   ├── common/             # secret_provider.py (Lazy 1.5s Vault + KMS fallback), payload_mapper.py, emf_logger.py
│   ├── submits_handler/    # handler.py, forms_registry.json (per-form services & recaptcha_enabled)
│   ├── stream_processor/   # handler.py (Thin Orchestrator: ConsistentRead guard, ThreadPoolExecutor, total_max_attempts=1, 1 UpdateItem)
│   ├── oauth_token_fetcher/# handler.py (Unified Okta + Salesforce L1/L2 token broker + refresh_lock_until lease)
│   ├── ccm_email_sender/   # handler.py, ccm-mappings.json
│   ├── ses_email_sender/   # handler.py, ses-mappings.json (Static external vs full internal HTML template)
│   ├── s3_storage_adapter/ # handler.py, s3-storage-mappings.json (Demo active: *email -> email, Conditional Write If-None-Match + S3 Metadata)
│   └── salesforce_adapter/ # handler.py, salesforce-mappings.json (Modular Day-2, Salesforce OAuth)
└── scripts/
    └── dr_reconcile_stream.py # Option 3A Zero-GSI DR Stream Reconciler
```

---

## 6. Master FinOps, Security & Reliability Hardening Scorecard

| Layer | Optimization / Architectural Decision | Concrete Impact |
|---|---|---|
| **Part 1 (Edge & Network)** | **API Gateway HTTP API v2** (`$1.00/M`) + **Native Gateway CORS** + **`disable_execute_api_endpoint`** (`false` in `dev` demo, `true` in `prod`) + **`combined-ca-bundle.pem`** (`certifi` + `bnc-root-ca-g2.pem`) + **Regional Network Map (`var.regional_network_config`)** | **-70%** API Gateway cost, **$0** `OPTIONS` preflight cost, direct API GW endpoint access in `dev` demo with zero WAF bypass in `prod`, and clean TLS verification across both AWS VPC Endpoints and CloudGuard proxy in CA & EU. |
| **Part 2 (Ingestion & Storage)** | **Lazy Handler-Level Vault Client (`1.5s` timeout) + KMS `plaintext_wo` Fallback** + **2-Level reCAPTCHA (`action` + `hostname` + `2.0s` timeout)** + **Clean UTF-8 Storage (no ingress `html.escape`)** + **`_`-Key Stripping** + **Zero-GSI Flat Schema (`NEW_AND_OLD_IMAGES`)** | Eliminates Lambda `INIT` crashes during corporate Vault outages, prevents token replay & `_dry_run` spoofing, preserves clean customer names (`O'Brien`) & full caller metadata, and supports ~100/day (~1k-2k/mo) with zero GSI write overhead. |
| **Part 3 (Orchestration & Auth)** | **`batch_size = 2` + `SequenceNumber` Reporting** + **Always-On `ConsistentRead GetItem` (`$0.006/mo`)** + **`boto3` `total_max_attempts = 1` & `FunctionError` Check** + **1 Consolidated `UpdateItem`** (`PURGE_PAYLOAD_ON_COMPLETED` toggle) + **Unified `oauth-token-fetcher`** | Zero parent timeout kills, zero SDK duplicate sends, **-75%** `UpdateItem` writes, full `payload` inspection in dev/demo with one-flag **Law 25 PII purge** in prod, and **-50%** token-broker Lambdas. |
| **Part 3 (Service Adapters)** | **Option A Adapter-Owned `<service>-mappings.json`** (`s3-storage-mappings.json` live for demo; `client_email`/`user_email`/`email` -> `email`) + **Typed Outcomes (`DISPATCH_ACCEPTED`, `PERMANENT_DATA_ERROR`, `PLATFORM_CONFIG_OR_PAUSED`, `TRANSIENT_ERROR`)** + **Anti-Phishing Static External SES Templates** | Zero mapping/regex bloat in `submits-handler`/`stream-processor`, unified email normalization in S3 demo, zero lost emails during temporary SES pauses (`HTTP 400`), and zero open-relay phishing risk. |
| **S3 Storage (`s3_storage`)** | **S3 Conditional Writes (`If-None-Match: *`)** + **S3 Metadata (Iceberg Journal Table)** + **S3 Bucket Keys (`SSE-KMS`)** + **Bidirectional CRR (`CA <-> EU`)** + **Non-PII Metadata Allowlist** | Zero `HeadObject` round-trips (native idempotency on `412`), live Athena SQL analytics without ETL/crawlers, ~99% KMS request savings, DR parity, and strict Law 25 PII separation. |
| **Day-0 Observability** | **Synchronized CloudWatch EMF (`NBC.DigitalContent.Forms`) & Datadog Terraform Monitors (`custom_monitors.tf`)** + **PII Log Redaction** | Zero external HTTP telemetry latency and 1:1 query alignment between emitted EMF metrics and production P1/P2/P3 Datadog monitors. |
