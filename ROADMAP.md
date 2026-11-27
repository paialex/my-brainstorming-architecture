# NBC Digital Content Forms (`AppID 3032`) — End-to-End Architecture & Delivery Roadmap

> **Target Infrastructure Repo:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`  
> **Master Blueprint:** [`ARCHITECTURE.md`](./ARCHITECTURE.md)  
> **Presentation & Study Script:** [`presentation/nbc-architecture-slides.html`](./presentation/nbc-architecture-slides.html) | [`presentation/SPEAKER_SCRIPT.md`](./presentation/SPEAKER_SCRIPT.md)

---

## Completed Baseline Artifacts

- [x] **Master Architecture Blueprint:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) (6 Well-Architected pillars, Terraform 4-layer DAG, FinOps/Security scorecard)
- [x] **5 Agent-Ready Specs (`specs/`):**
  - [`specs/submits-handler-spec.md`](./specs/submits-handler-spec.md) (`forms_registry.json` `entities` map, mock Vault/reCAPTCHA modes, full caller metadata, `nbc-<uuidv7>`)
  - [`specs/dynamodb-submits-table-spec.md`](./specs/dynamodb-submits-table-spec.md) (`PAY_PER_REQUEST`, Zero GSI for ~100/day, `NEW_AND_OLD_IMAGES`, Active-Active Global Table)
  - [`specs/stream-processor-and-esm-spec.md`](./specs/stream-processor-and-esm-spec.md) (Thin orchestrator, `$0` ESM filters, `batch_size=2`, `pf=5`, `max_age=1h`, `ConsistentRead`, 1 `UpdateItem`)
  - [`specs/sqs-stream-dlq-spec.md`](./specs/sqs-stream-dlq-spec.md) (`02-storage/sqs_dlq.tf`, `DDBStreamBatchInfo` pointer model, P2 alarms, 30-day replay runbook)
  - [`specs/s3-storage-service-spec.md`](./specs/s3-storage-service-spec.md) (`s3-storage-mappings.json` `*email -> email` normalization, `If-None-Match: *`, S3 Metadata Iceberg journal, Bidirectional CRR)
- [x] **Executive 12-Slide Presentation & English Study Script:** Frontend (AEM), AWS Backend, 4 Archify diagrams (`01`-`04`), 3 Live Demo scenarios, DR strategy, and 8-question Q&A Cheat Sheet.

---

## Phase 1 — Immediate Team Demo Prep *(Priority: Now)*

- [ ] **Implement the 5 Completed Specs in `digitalcontent-aws-infrastructure`:**
  - `02-storage`: `dynamodb_submits.tf`, `sqs_dlq.tf` (using `aws:PrincipalAccount`), `s3_archive.tf` (`S3 Metadata` v2 Journal Table configuration).
  - `03-compute`: `submits-handler`, `stream-processor` + `esm.tf`, `s3-storage-adapter`.
  - `04-api`: `POST /submits` with `disable_execute_api_endpoint = false` in `dev` for direct Bruno calls.
- [ ] **Verify `01-foundation` KMS Key Policy for S3 Metadata in `dev`:** Ensure the CMK policy permits `metadata.s3.amazonaws.com` and `maintenance.s3tables.amazonaws.com`, and validate one live Athena SQL query against the Iceberg Journal Table.
- [ ] **Build Bruno Collection for the 3 Live Demo Scenarios:**
  1. **Demo 1 (Happy Path -> SES):** Valid payload -> instant `202 Accepted` (`nbc-<uuidv7>`) -> inspect `metadata` and `COMPLETED` in DynamoDB.
  2. **Demo 2 (Urgent Promo -> CI/CD -> S3):** Unregistered promo fails with `400 UNKNOWN_FORM` -> add entity (`s3_storage`) to `forms_registry.json` -> deploy via GitHub Actions -> resend with `client_email` -> verify normalized `email` in S3 JSON.
  3. **Demo 3 (Custom React Product Picker & Isolation):** React app submits to `["s3_storage", "ses"]` -> S3 saves cleanly (`SENT`) while SES fails -> remove `"ses"` from `target_services` in JSON -> re-submit -> React seeds 100% into S3.
- [ ] **Run 2-3 Speaking Rehearsals:** Practice [`presentation/SPEAKER_SCRIPT.md`](./presentation/SPEAKER_SCRIPT.md), focusing on clear pronunciation (`AEM` vs `AWS IAM`, `E-S-M`) and the 8 Q&A responses.

---

## Phase 2 — Missing Backend Service Specs *(Post-Demo)*

- [ ] **Unified Auth Service (`oauth-token-fetcher`) & Token Cache DB:**
  - Author agent-ready spec for `oauth-token-fetcher` (Okta client auth for CCM + Salesforce's own OAuth2 for CRM, L1 RAM + L2 DynamoDB `refresh_lock_until` lease, token rotation).
  - Unify cache table naming consistently across all docs and diagrams (`oauth-token-cache` in `ARCHITECTURE.md` vs `auth-token-cache` in diagrams).
- [ ] **Remaining Downstream Adapter Specs (Option A — Adapter-Owned `<service>-mappings.json`):**
  - `ses-email-sender` (cross-account IAM into `Account 6400`, `ses-mappings.json`, static anti-phishing external email template, sink `html.escape()`).
  - `ccm-email-sender` (`ccm-mappings.json`, template selection contract, persistent `urllib3` Keep-Alive pool, `4xx`/`5xx` classification).
  - `salesforce-adapter` (`salesforce-mappings.json`, Salesforce OAuth2, idempotent CRM upsert using `submission_id` as External ID so retries never duplicate tickets).
- [ ] **Two-Plane Secret Provider Spec (`src/common/secret_provider.py`):**
  - Detail production `SECRETS_MODE = "vault"` (`:8200`, `1.5s` lazy handler-level timeout) + KMS `plaintext_wo` fallback and circuit-breaker behavior during Vault outages.

---

## Phase 3 — Edge, Networking, mTLS, Route 53 & Live reCAPTCHA *(Pre-Stage / Pre-Prod)*

- [ ] **Edge & mTLS Spec (`Akamai -> F5 BIG-IP -> Route 53 -> API Gateway v2`):**
  - Specify Regional Custom Domain + mTLS (`S3 truststore.pem` and zero-downtime certificate rotation).
  - Lock `disable_execute_api_endpoint = true` in `stage` and `prod`.
  - Finalize CORS policy (`https://*.nbc.ca`, `Origin`, `Referer`, `X-Page-Url`), `combined-ca-bundle.pem`, and CloudGuard outbound proxy routing.
- [ ] **Resolve Route 53 Failover & Health Check Design Under mTLS:**
  - Address AWS constraint that standard Route 53 HTTPS Health Checks do not present mTLS client certificates -> finalize **CloudWatch Alarm Health Check** (VPC Synthetics Canary / API GW `5XXError`) or Akamai GTM / F5 health probing, and specify `GET /health` if used.
- [ ] **Live reCAPTCHA v3 (`RECAPTCHA_MODE = "live"`):**
  - Implement and test **`hostname` verification** (`nbc.ca` domain allowlist) inside `src/submits_handler/recaptcha_provider.py`.
  - Document fail-closed vs fail-open policy when Google `siteverify` times out (`> 2.0s`).

---

## Phase 4 — Disaster Recovery, Reconciler & Controlled Failback *(Prod Readiness)*

- [ ] **DR Reconciler Spec (`scripts/dr_reconcile_stream.py`):**
  - Define trigger mode (manual SRE runbook vs EventBridge automation during failover), stale item threshold (e.g., `PENDING > 5 min`), `--dry-run` mode, and `Scan` filter guardrails.
- [ ] **Failback Step Function Spec (ASL + Verification Lambdas):**
  - Specify exact Step Function states: validate `ca-central-1` health -> verify `DynamoDB ReplicationLatency == 0` -> verify `S3 OperationsPendingReplication == 0` -> SRE approval gate -> switch Route 53 DNS to Canada -> monitor Ireland stream drain.
- [ ] **DR GameDay / Chaos Validation Checklist:**
  - End-to-end test procedure covering failover (`CA -> EU`), stranded item `DR_RETRY` reconciliation, S3 `412 PreconditionFailed` idempotency, and controlled failback (`EU -> CA`).

---

## Phase 5 — Québec Law 25, Observability, CI/CD & Visual Polish

- [ ] **Final Law 25 / Privacy Sign-Off (Before Prod Go-Live):**
  - Toggle `PURGE_PAYLOAD_ON_COMPLETED = "true"` in `prod` Terraform `tfvars`.
  - Finalize `prod` rules for `metadata.caller` (e.g., hashing `client_ip` and scrubbing sensitive query params from `referer` if needed).
  - Confirm `COMPLETED_WITH_ERRORS` retention policy and 30-day S3 Archive expiration with Security / Legal.
  - Audit all CloudWatch & Datadog logs to ensure zero PII leakage.
- [ ] **Unified Observability & Alerting Spec (CloudWatch EMF + Datadog):**
  - Consolidate EMF metric schemas (`NBC.DigitalContent.Forms`), X-Ray / `submission_id` correlation, and P1/P2/P3 Datadog monitors (`stream-dlq > 0`, `IteratorAge`, `5XXError`, reCAPTCHA failure spikes, S3 CRR lag, DynamoDB throttling).
- [ ] **Formal Frontend API Contract (OpenAPI) & CI Config Guardrails:**
  - Publish OpenAPI / JSON Schema for `POST /submits` (for AEM & React teams, documenting `202`/`400`/`403`/`413`/`429`/`500`).
  - Add GitHub Actions **pre-deploy JSON validators** for `forms_registry.json` and `<service>-mappings.json` (schema checks, regex compilation checks, valid service keys).
- [ ] **Visual Diagram Refresh (Diagrams 02 & 04):**
  - Update [`presentation/diagrams/02-submits-handler-validation-flow.html`](./presentation/diagrams/02-submits-handler-validation-flow.html) (`entities["{type}_{subtype}"]`, `referer`/`x-page-url`, `413` guard).
  - Update [`presentation/diagrams/04-dr-failover-and-failback.html`](./presentation/diagrams/04-dr-failover-and-failback.html) (`EU Orchestrator` showing S3 `412`-safe + `CCM`/`Salesforce`, and finalized Phase 3 health check mechanism).
