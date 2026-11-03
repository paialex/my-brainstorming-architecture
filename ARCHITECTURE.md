# NBC Digital Content Form Submission & Delivery Platform — Master Architecture (`AppID 3032`)

> **Repository Target:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`
> **Application ID:** `3032` (`digitalcontent`)
> **AWS Accounts:** Non-Prod `205785239932` (`dev`, `qa`, `stage` in `ca-central-1`) | Prod `624221753672` (`production` in `ca-central-1` Primary & `production-dr` in `eu-west-1` DR)
> **Interactive Visual Suite (Archify HTML):**
> - **Master End-to-End Topology:** [`architecture.html`](./architecture.html)
> - **Part 1 — Networking, Edge & mTLS Ingress:** [`architecture/01-networking-and-edge-ingress.html`](./architecture/01-networking-and-edge-ingress.html)
> - **Part 2 — Ingestion Handler, DynamoDB & Streams:** [`architecture/02-ingestion-persistence-and-streams.html`](./architecture/02-ingestion-persistence-and-streams.html)
> - **Part 3 — Stream Orchestrator, OAuth Broker & Adapters:** [`architecture/03-orchestration-auth-and-adapters.html`](./architecture/03-orchestration-auth-and-adapters.html)
> - **Deep-Dive 4 — End-to-End Request & Async Sequence Trace:** [`architecture/04-end-to-end-request-sequence.html`](./architecture/04-end-to-end-request-sequence.html)
> - **Deep-Dive 5 — Submission & Adapter State Machine Lifecycle:** [`architecture/05-submission-and-service-state-lifecycle.html`](./architecture/05-submission-and-service-state-lifecycle.html)
> - **Deep-Dive 6 — Declarative Field Mapping & Secret Retrieval Workflow:** [`architecture/06-declarative-mapping-and-secret-workflow.html`](./architecture/06-declarative-mapping-and-secret-workflow.html)

---

## 1. Executive Summary & Architectural Vision

The **NBC Digital Content Form Submission Platform (`AppID 3032`)** is a multi-region, event-driven serverless backend on AWS that receives customer form submissions (`POST /submits`) from Adobe Experience Manager (AEM) pages on `nbc.ca`, validates and persists them in `< 50 ms` (`HTTP 202 Accepted`), and asynchronously orchestrates downstream deliveries to:
1. **NBC Enterprise CCM (Customer Communication Management)** via Okta OAuth2 (`client_secret_basic` or `private_key_jwt`).
2. **Central AWS SES (`Account 6400`)** for internal back-office notifications and static customer confirmation emails.
3. **Salesforce CRM** (modular Day-2 adapter governed by `enable_salesforce_adapter`).

### Documentation Structure (Master + 3 Core Domain Specifications)

| Document | Scope | Interactive Diagram |
|---|---|---|
| **[`ARCHITECTURE.md`](./ARCHITECTURE.md)** *(This File)* | End-to-end system map, environment/domain matrix, resource & IAM inventory, Terraform 4-layer layout, and Master FinOps/Hardening Scorecard. | [`architecture.html`](./architecture.html) |
| **[`architecture/01-networking-and-edge-ingress.md`](./architecture/01-networking-and-edge-ingress.md)** | **Part 1 — Networking, Edge & mTLS Ingress:** Split-Horizon DNS (`*.bngf.local`), 2-Hop TLS (`Akamai WAF` $\rightarrow$ `F5 BIG-IP` L4 Pass-Through $\rightarrow$ `API Gateway HTTP API v2` mTLS), Private VPC (`shared-1`) with regional network maps (`var.regional_network_config`), Firewall-as-Code (`3032-nbc.yaml`), and `combined-ca-bundle.pem` (`certifi` + `bnc-root-ca-g2.pem`) for VPC Endpoints + CloudGuard egress. | [`01-networking-and-edge-ingress.html`](./architecture/01-networking-and-edge-ingress.html) |
| **[`architecture/02-ingestion-persistence-and-streams.md`](./architecture/02-ingestion-persistence-and-streams.md)** | **Part 2 — Ingestion, Persistence & Streams:** `submits-handler` Lambda, 2-Level Google reCAPTCHA toggle (`action` + `hostname` + `1.5s/2.0s` timeout), Lazy Handler-Level Two-Plane Secret Retrieval (Vault `:8200` + KMS `plaintext_wo` fallback without `INIT` crash risk), clean UTF-8 form-agnostic validation (`_`-key stripping), unified flat `form-submits` Global Table (`NEW_AND_OLD_IMAGES` Stream), and `oauth-token-cache`. | [`02-ingestion-persistence-and-streams.html`](./architecture/02-ingestion-persistence-and-streams.html) |
| **[`architecture/03-orchestration-auth-and-adapters.md`](./architecture/03-orchestration-auth-and-adapters.md)** | **Part 3 — Orchestrator, OAuth Broker & Adapters:** Zero-Cost ESM transition filter (`INSERT PENDING` + `MODIFY DR_RETRY` with `OldImage` & `execution_region` guard), `stream-processor` (`batch_size = 2`, `SequenceNumber` failure reporting, always-on `ConsistentRead`, `total_max_attempts = 1` + `FunctionError` check, 1 Consolidated `UpdateItem` with `REMOVE payload` on `COMPLETED` for Law 25), Unified `oauth-token-fetcher` (`L1 RAM` + `L2 DDB` + `refresh_lock_until` lease), and Self-Adapting Adapters with `<service>-mappings.json` (`overrides -> field_map -> default_aliases -> defaults`), typed outcomes (`DISPATCH_ACCEPTED`, `PERMANENT_DATA_ERROR`, `PLATFORM_CONFIG_OR_PAUSED`, `TRANSIENT_ERROR`), and anti-phishing SES templates. | [`03-orchestration-auth-and-adapters.html`](./architecture/03-orchestration-auth-and-adapters.html) |
| **[`POTENTIAL_IMPROVEMENTS.md`](./POTENTIAL_IMPROVEMENTS.md)** | **Phase-2 Backlog (`PI-01`..`PI-04`):** Cross-Account SES v2 Readiness Gate & Bounce Loop, Akamai Client Cert Subject Pinning & `403` Monitors, Client `X-Idempotency-Key`, and Sparse GSI (`GSI_PendingWork`). | — |
| **[`day0-observability/`](./day0-observability/01-STEP-BY-STEP-ONBOARDING-GUIDE.md)** | **Day-0 Observability Package:** Enroller manifest (`3032.yaml`), Datadog Terraform monitors (`custom_monitors.tf`), and CloudWatch EMF metrics (`NBC.DigitalContent.Forms`). | — |
| **[`SES_DIRECT_IAM_VERIFICATION_GUIDE.md`](./SES_DIRECT_IAM_VERIFICATION_GUIDE.md)** | **SES Direct IAM Verification Runbook:** How to test cross-account `ses:SendEmail` against Central SES (`6400`) without Vault keys. | — |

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
        StreamProc -.->|"Optional Flag"| SF["salesforce-adapter\n(salesforce-mappings.json)"]
        CCM & SF -->|"Get Token (L1 RAM / L2 DDB)\nrefresh_lock_until Lease"| OAuth["oauth-token-fetcher\n(provider: okta | salesforce)"]
        OAuth <-->|"PK: cache_key"| TokenCache[("oauth-token-cache\nRegional DDB")]
        StreamProc -->|"1 Consolidated UpdateItem\n(REMOVE payload on COMPLETED)"| DDB
    end
```

---

## 3. Complete Resource & IAM Role Inventory

### 3.1 Compute Layer (`03-compute` — 5 Active Lambdas + 1 Modular Lambda)

All Lambda functions run on **`python3.14` (`arm64` / AWS Graviton2)** inside the `shared-1` Private VPC subnets (`var.regional_network_config[local.region].subnet_ids`), bound to the regional Security Group (`digitalcontent-3032-sgr-{npr,prd}-lambda`), and use a packaged **`combined-ca-bundle.pem` (`certifi` + `bnc-root-ca-g2.pem`)** via `SSL_CERT_FILE` and `AWS_CA_BUNDLE`:

| # | Function Name (`digitalcontent-3032-lmb-...`) | Memory / Timeout | Concurrency | IAM Role (`permissions-as-code`) | Core Responsibility |
|---|---|---|---|---|---|
| 1 | **`{npr,prd}-submits-handler`** | `256 MB` / `15s` | Reserved = `30` | `CustomSecretManagement-${prefix}-sub` | Validates `<= 64 KB` payload, strips `_`-prefixed reserved keys, runs 2-level reCAPTCHA (`action` + `hostname`), writes clean UTF-8 item to `form-submits`, returns `HTTP 202` + `submission_id`. |
| 2 | **`{npr,prd}-stream-processor`** | `256 MB` / `60s` | Unreserved (ESM `batch=2`, `pf=2`) | `Custom-${prefix}-stream-proc` *(Dedicated non-Vault role)* | Runs `ConsistentRead GetItem`, invokes pending adapters in parallel (`total_max_attempts=1`, checks `FunctionError`), classifies typed outcomes, writes **1 Consolidated `UpdateItem`** (`REMOVE payload` on `COMPLETED`). |
| 3 | **`{npr,prd}-oauth-token-fetcher`** | `128 MB` / `10s` | Unreserved | `CustomSecretManagement-${prefix}-oau` | Unified OAuth2 Token Broker (`"provider": "okta" \| "salesforce"`, `auth_method: "client_secret_basic" \| "private_key_jwt"`) with L1 RAM + L2 `oauth-token-cache` (`refresh_lock_until` lease) and `{"verify": true}` mode. |
| 4 | **`{npr,prd}-ccm-email-sender`** | `128 MB` / `20s` | Unreserved | `Custom-${prefix}-ccm` | Maps form fields via `ccm-mappings.json` (`overrides -> field_map -> default_aliases -> defaults`), fetches Okta token, dispatches to NBC CCM API via global `urllib3` Keep-Alive pool. |
| 5 | **`{npr,prd}-ses-email-sender`** | `128 MB` / `20s` | Unreserved | `Custom-${prefix}-ses` (or `CustomSecretManagement-${prefix}-ses`) | Maps form fields via `ses-mappings.json`, applies `html.escape()` at sink, enforces static template for external recipients (anti-phishing), sends via Central SES (`6400`). |
| 6 | **`{npr,prd}-salesforce-adapter`** *(Modular)* | `128 MB` / `20s` | Disabled by default (`enable_salesforce_adapter = false`) | `Custom-${prefix}-sf` | Maps form fields via `salesforce-mappings.json`, fetches Salesforce token from `oauth-token-fetcher`, creates CRM Lead/Case. |

---

### 3.2 Storage & Messaging Layer (`02-storage`)

| Resource | Physical Name | Type & Scope | Key Configuration |
|---|---|---|---|
| **`form-submits` Table** | `digitalcontent-{stage}-3032-storage-submits` | DynamoDB Global Table (`ca-central-1` $\leftrightarrow$ `eu-west-1` in Prod) | PK: `submission_id (S)` \| **Zero GSI** \| `PAY_PER_REQUEST` \| `ttl` (30 days) \| `REMOVE payload` on `COMPLETED` (Law 25) \| `stream_view_type = "NEW_AND_OLD_IMAGES"` \| `PITR = true` in Prod only \| KMS CMK encrypted. |
| **`oauth-token-cache` Table** | `digitalcontent-{stage}-3032-storage-oauth-cache` | DynamoDB Regional Table (No cross-region replica) | PK: `cache_key (S)` (`<provider>#<stage>#<scope>`) \| `PAY_PER_REQUEST` \| `ttl` \| `refresh_lock_until (N)` & `token_version (N)` \| `PITR = false` \| KMS CMK encrypted. |
| **`stream-dlq` Queue** | `digitalcontent-3032-sqs-{npr,prd}-stream-dlq` | Amazon SQS Standard Queue (Regional) | `message_retention_seconds = 1209600` (14 days) \| KMS CMK encrypted \| Target of `stream-processor` ESM `on_failure` after 3 retries. |

---

## 4. Environment, Account & Endpoint Matrix

| Stage | AWS Account | Region(s) | Public Akamai Hostname | Internal Route 53 Custom Domain (`04-api`) | reCAPTCHA Default (`RECAPTCHA_ENABLED`) |
|---|---|---|---|---|---|
| **`dev`** | `205785239932` | `ca-central-1` | `informational-dev.apis.nbc.ca` | `apis-dev.3032.npr.aws.bngf.local` | `"false"` (Bypassed for automated dev tests) |
| **`qa`** | `205785239932` | `ca-central-1` | `informational-qa.apis.nbc.ca` | `apis-qa.3032.npr.aws.bngf.local` | `"false"` (Or `"true"` with Google test keys) |
| **`stage`** | `205785239932` | `ca-central-1` | `informational-stage.apis.nbc.ca` | `apis-stage.3032.npr.aws.bngf.local` | `"true"` (Governed per-form by `forms-registry.json`) |
| **`production`** | `624221753672` | `ca-central-1` (Primary) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` | `"true"` (**Mandatory** for external-recipient forms) |
| **`production-dr`** | `624221753672` | `eu-west-1` (DR) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` | `"true"` (**Mandatory** for external-recipient forms) |

---

## 5. Terraform Repository Layout (4 Decoupled Layers)

```text
digitalcontent-aws-infrastructure/
├── terraform/
│   ├── 01-foundation/      # KMS Multi-Region Keys, S3 mTLS Truststore Bucket, ACM Certs, Regional Network Lookups
│   ├── 02-storage/         # DynamoDB form-submits (Global Table, NEW_AND_OLD_IMAGES), oauth-token-cache, SQS stream-dlq
│   ├── 03-compute/         # 5 Lambdas (arm64, combined-ca-bundle.pem), KMS plaintext_wo Secrets, ESM + Transition Filter
│   └── 04-api/             # API Gateway HTTP API v2, Custom Domain mTLS, Native CORS, Profile B Stage Throttling
├── src/
│   ├── common/             # secret_provider.py (Lazy 1.5s Vault + KMS fallback), payload_mapper.py, emf_logger.py
│   ├── submits_handler/    # handler.py, forms-registry.json (per-form services & recaptcha_enabled)
│   ├── stream_processor/   # handler.py (ConsistentRead guard, ThreadPoolExecutor, total_max_attempts=1, 1 UpdateItem)
│   ├── oauth_token_fetcher/# handler.py (Unified Okta + Salesforce L1/L2 token broker + refresh_lock_until lease)
│   ├── ccm_email_sender/   # handler.py, ccm-mappings.json
│   ├── ses_email_sender/   # handler.py, ses-mappings.json (Static external vs full internal HTML template)
│   └── salesforce_adapter/ # handler.py, salesforce-mappings.json (Modular Day-2)
└── scripts/
    └── dr_reconcile_stream.py # Option 3A Zero-GSI DR Stream Reconciler
```

---

## 6. Master FinOps, Security & Reliability Hardening Scorecard

| Layer | Optimization / Architectural Decision | Concrete Impact |
|---|---|---|
| **Part 1 (Edge & Network)** | **API Gateway HTTP API v2** (`$1.00/M`) + **Native Gateway CORS** + **`disable_execute_api_endpoint = true`** + **`combined-ca-bundle.pem`** (`certifi` + `bnc-root-ca-g2.pem`) + **Regional Network Map (`var.regional_network_config`)** | **-70%** API Gateway cost, **$0** `OPTIONS` preflight cost, zero WAF bypass, and clean TLS verification across both AWS VPC Endpoints and CloudGuard proxy in CA & EU. |
| **Part 2 (Ingestion & Storage)** | **Lazy Handler-Level Vault Client (`1.5s` timeout) + KMS `plaintext_wo` Fallback** + **2-Level reCAPTCHA (`action` + `hostname` + `2.0s` timeout)** + **Clean UTF-8 Storage (no ingress `html.escape`)** + **`_`-Key Stripping** + **Unified Flat Schema (`NEW_AND_OLD_IMAGES`)** | Eliminates Lambda `INIT` crashes during corporate Vault outages, prevents token replay & `_dry_run` spoofing, preserves clean customer names (`O'Brien`) for CRM/CCM, and enables `$0` transition filtering. |
| **Part 3 (Orchestration & Auth)** | **`batch_size = 2` + `SequenceNumber` Reporting** + **Always-On `ConsistentRead GetItem` (`$0.006/mo`)** + **`boto3` `total_max_attempts = 1` & `FunctionError` Check** + **1 Consolidated `UpdateItem` with `REMOVE payload` on `COMPLETED` (Law 25)** + **Unified `oauth-token-fetcher`** | Zero parent timeout kills, zero SDK duplicate sends, **-75%** `UpdateItem` writes, automatic **Québec Law 25 PII purge** upon delivery completion, and **-50%** token-broker Lambdas. |
| **Part 3 (Service Adapters)** | **Option 1 `<service>-mappings.json` (`overrides -> field_map -> default_aliases -> defaults`)** + **Typed Outcomes (`DISPATCH_ACCEPTED`, `PERMANENT_DATA_ERROR`, `PLATFORM_CONFIG_OR_PAUSED`, `TRANSIENT_ERROR`)** + **Anti-Phishing Static External SES Templates** | Zero code changes in `submits-handler`/`stream-processor` when onboarding new forms, zero lost emails during temporary SES pauses (`HTTP 400`), and zero open-relay phishing risk. |
| **Day-0 Observability** | **Synchronized CloudWatch EMF (`NBC.DigitalContent.Forms`) & Datadog Terraform Monitors (`custom_monitors.tf`)** + **PII Log Redaction** | Zero external HTTP telemetry latency and 1:1 query alignment between emitted EMF metrics and production P1/P2/P3 Datadog monitors. |
