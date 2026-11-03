# Datadog Dashboards, SLOs & Alerting Strategy (`AppID 3032` — `digitalcontent`)

> **Purpose:** Complete design blueprint for the Datadog Dashboards (Boards), Service Level Objectives (SLOs), Alert Severity Matrix (P1/P2/P3), and FinOps/Performance optimizations for the Observability & DR layer.

---

## 1. Recommended Datadog Dashboards (3 Core Boards to Create)

To avoid cluttered "wall-of-charts" dashboards, we recommend creating **3 focused Datadog Dashboards** (which can also be defined as `datadog_dashboard` resources in `manifests/3032/{nonprod,prod}/dashboards.tf`):

---

### 📊 Board 1: Executive & Product Funnel Board — *"3032 — AEM Forms Business Funnel & SLA"*
**Target Audience:** Product Owners, AEM Form Authors, Delivery Leads, and Support L1/L2.
**Template Variables:** `$env` (`development`, `staging`, `production`, `production_dr`), `$form_type` (`*`), `$region` (`ca-central-1`, `eu-west-1`).

| Widget Group | Widgets to Include | Datadog / EMF Metrics Used | Why This Widget Is Essential |
| :--- | :--- | :--- | :--- |
| **1. Top-Line KPIs (Query Value / SLO Banner)** | • **Total Submissions (24h / 7d)**<br/>• **End-to-End Delivery Success % (`COMPLETED / Received`)**<br/>• **Ingress Availability SLO (`99.95%` non-5xx)**<br/>• **Active Region Traffic Split (`ca-central-1` vs `eu-west-1`)** | `NBC.DigitalContent.Forms.SubmissionsReceived`, `NBC.DigitalContent.Forms.RecordsProcessed`, `aws.apigateway.count` | Answers in 3 seconds: *"Is the form platform healthy, and which region is currently serving live traffic?"* |
| **2. Form Conversion & Validation Funnel** | • **Submissions by `FormType` (Stacked Bar)**<br/>• **Rejected at Ingress: Validation vs reCAPTCHA (`400`/`403`)**<br/>• **reCAPTCHA Score Distribution (`p10`, `p50`, `p95`)** | `SubmissionsReceived` by `FormType`, `ValidationFailures`, `RecaptchaFailures` | Immediately spots if a broken AEM frontend release or bot wave is spiking `400` or `reCAPTCHA` rejections on a specific form. |
| **3. Downstream Delivery by Service (`ccm`, `ses`, `salesforce`)** | • **Success vs `4xx` Mapping Error vs `5xx` Retry by `TargetService`**<br/>• **Top Forms with `AdapterMappingFailures` (Toplist)** | `NBC.DigitalContent.Adapters.AdapterRequests` by `{Adapter, Status}`, `AdapterMappingFailures` by `{FormType}` | Shows AEM authors and devs if a new form (e.g. `form_b` with `user_email`) has a missing field mapping in `<service>-mappings.json`. |

---

### ⚙️ Board 2: Engineering & Pipeline Deep-Dive Board — *"3032 — Serverless Ingestion, Stream Orchestration & Auth"*
**Target Audience:** Cloud Engineers, SRE / On-Call (`SUPPORT-AEM`), Architects.

| Widget Group | Widgets to Include | Datadog / AWS Metrics Used | Why This Widget Is Essential |
| :--- | :--- | :--- | :--- |
| **1. Layer `04-api` & `submits-handler` (Ingress)** | • **API Gateway RPS vs `20 RPS / 30 Burst` Limit**<br/>• **HTTP `200` vs `4xx` vs `429` (Throttled) vs `5xx`**<br/>• **`submits-handler` Concurrent Executions vs Reserved Concurrency (`30`)**<br/>• **p50 / p95 / p99 Latency (`API Gateway` vs `submits-handler`)** | `aws.apigateway.count`, `aws.apigateway.4xx`, `aws.apigateway.5xx`, `aws.lambda.concurrent_executions`, `aws.lambda.duration` | Shows how close traffic is to the `Profile B` (`20 RPS` / `30` concurrency) ceiling and whether cold starts or reCAPTCHA calls affect latency. |
| **2. Layer `02-storage` & `stream-processor` (Stream Health)** | • **DynamoDB Stream `IteratorAge` (ms) — Primary vs DR**<br/>• **`stream-dlq` Visible Messages (`ApproximateNumberOfMessagesVisible`)**<br/>• **Batch Efficiency (`RecordsProcessed` per `stream-processor` Invoke)**<br/>• **Global Table Replication Latency (`ReplicationLatency` `ca-central-1` $\leftrightarrow$ `eu-west-1`)** | `aws.lambda.iterator_age`, `aws.sqs.approximate_number_of_messages_visible`, `aws.dynamodb.replication_latency` | **The single most important operational panel:** if `IteratorAge` climbs, a downstream service is slowing down the stream; if `ReplicationLatency` climbs, RPO is degrading. |
| **3. Unified Token Broker (`oauth-token-fetcher`) & Vault Resilience** | • **Token Cache Hit Ratio: `L1 RAM` vs `L2 DynamoDB` vs `LIVE_MINT`**<br/>• **Upstream `401` Self-Healing Events (`RejectedTokenRefresh`)**<br/>• **Vault Extension vs Break-Glass KMS Fallback (`VaultFallbackUsed`)**<br/>• **Okta & Salesforce OAuth Endpoint Latency (`TokenMintLatencyMs`)** | `NBC.DigitalContent.Tokens.TokenRequestCount` by `{Provider, CacheTier}`, `RejectedTokenRefresh`, `VaultFallbackUsed` | Proves our `95%–99%` L1+L2 cache hit rate and immediately shows if HashiCorp Vault had a blip and triggered our KMS `plaintext_wo` fallback! |

---

### 🛡️ Board 3: Multi-Region Disaster Recovery & FinOps Command Center — *"3032 — DR Readiness & FinOps Scorecard"*
**Target Audience:** DR Drill Coordinators, FinOps / Cloud Governance Committee.

| Widget Group | Widgets to Include | Datadog / AWS Metrics Used | Why This Widget Is Essential |
| :--- | :--- | :--- | :--- |
| **1. Active-Passive DR Readiness (`ca-central-1` vs `eu-west-1`)** | • **Side-by-Side Health Status (`production` vs `production_dr`)**<br/>• **Global Table `ReplicationLatency` & `PendingReplicationCount`**<br/>• **Option 3A DR Reconciler Activity (`DrReconciledRecords`)** | `aws.dynamodb.replication_latency`, `aws.dynamodb.pending_replication_count`, `NBC.DigitalContent.Forms.DrReconciledRecords` | Used live during semi-annual DR failover exercises to prove `RPO ≈ 1s` and verify that Option 3A claimed `100%` of in-flight records. |
| **2. FinOps & Efficiency Telemetry** | • **DynamoDB Consumed `WRUs` / `RRUs` (`form-submits` vs `oauth-token-cache`)**<br/>• **Lambda GB-Seconds by Function (`arm64` `128MB` / `256MB`)**<br/>• **ESM Filter Drop Efficiency (`PutItem` count vs `stream-processor` Invocations)** | `aws.dynamodb.consumed_write_capacity_units`, `aws.lambda.invocations`, `aws.lambda. billed_duration` | Visualizes the real-time impact of our consolidated $O(1)$ writes and `1s` ESM batching window. |

---

## 2. Alert Catalog & Severity Routing Matrix (`P1` / `P2` / `P3`)

To prevent **Alert Fatigue** (waking up engineers at 3 AM for non-critical issues), all alerts are strictly tiered:

| Severity | Routing Target (`production`) | Response SLA | Which Alerts Belong Here? |
| :--- | :--- | :--- | :--- |
| **🚨 `P1 (Critical — Customer Impact / Data Loss Risk)`** | **ServiceNow Incident (`SUPPORT-AEM`) + MS Teams Prod Channel** | Immediate (15 min) | 1. **`stream-dlq` Messages Visible `> 0`** (A submission failed all 3 ESM retries and needs replay).<br/>2. **API Gateway `5xx` Rate `> 2%` over 5m** (Customers cannot submit forms).<br/>3. **`OAuthClientAuthFailure > 0`** (Okta or Salesforce rejected our RSA key even after Vault `recache`).<br/>4. **`stream-processor` `IteratorAge > 300,000 ms` (5 min)** (Stream processing is stalled). |
| **⚠️ `P2 (High — Degraded Performance / Partial Feature Issue)`** | **ServiceNow Ticket (`SUPPORT-AEM`) + MS Teams Prod Channel** | Business Hours / 2 Hours | 1. **Permanent `4xx` Downstream / Mapping Failure (`PermanentServiceFailures > 2`)** (An AEM form has a broken field mapping in `<service>-mappings.json`).<br/>2. **API Gateway `p95` Latency `> 1500ms`**.<br/>3. **Global Table `ReplicationLatency > 30,000 ms`** (`RPO` degraded between Canada and Europe).<br/>4. **Lambda `Throttles > 0`** (`submits-handler` hit the `30` Reserved Concurrency cap). |
| **ℹ️ `P3 (Warning / Operational Hygiene)`** | **MS Teams Channel Only (No ServiceNow Page)** | Next Business Day | 1. **`VaultFallbackUsed > 0`** (Vault Extension had a transient blip, but KMS `plaintext_wo` fallback succeeded seamlessly with zero user impact!).<br/>2. **Lambda Cold Start Ratio / Tagging Standard Warnings**.<br/>3. **All `development` and `staging` (`nonprod`) alerts**. |

---

## 3. FinOps, Performance & Maintenance Optimizations for Module 7 (Observability & DR)

Just like in Modules 3, 5, and 6, we evaluated the **Observability & DR layer (Module 7)** for hidden cloud costs, latency penalties, and maintenance traps. Here are **5 high-impact optimizations** we recommend locking for Module 7:

### 💡 Optimization 7.1 (Cost & Performance — Huge Savings!): Use CloudWatch Logs + EMF Ingestion Instead of Attaching the Heavy Datadog Lambda Extension Layer to Every Function

* **The Hidden Cost & Latency Trap:**
  * If you attach the **Datadog Lambda Extension Layer** directly onto all 6 Lambda functions (`submits-handler`, `stream-processor`, `oauth-token-fetcher`, `ccm-email-sender`, `ses-email-sender`, `product-catalog-populator`), the extension runs a second background agent inside every Lambda container:
    1. It consumes **`~45–60 MB` of RAM** (forcing you to upgrade functions from `128 MB` back to `256 MB`, doubling compute cost!).
    2. It adds **`+150–250ms` to cold starts** and **`+15–30ms` of post-invocation flush billing** on every single call!
    3. It requires every Lambda to fetch the Datadog API key from HashiCorp Vault (`.../provided/7788/.../datadog`).
* **The Optimization:**
  * **Do NOT attach the Datadog Lambda Extension Layer!**
  * Instead, rely on our **Structured JSON Logs (`logging_log_format = "JSON"`) + CloudWatch EMF Metrics (`stdout`) + `trace_context` (`correlation_id`, `dd_trace_id`)**, which the bank's existing AWS-Datadog account integration (`APP7788`) already ingests automatically from CloudWatch!
* **Impact:**
  * **Cost:** Keeps all adapters and token brokers at **`128 MB` RAM (`-50%` compute cost)** and **`0ms` post-invocation flush billing**.
  * **Performance:** **`150–250ms` faster cold starts** and zero Vault dependency for Datadog keys on non-Vault Lambdas (like `stream-processor`!).
  * **Maintenance:** Zero Datadog layer versions to upgrade in Terraform every quarter!

---

### 💡 Optimization 7.2 (Cost — CloudWatch Logs & Datadog Log Ingestion): Sample `DEBUG` Logs & Keep Success Logs Concise (`1 Line per Execution`)

* **The Hidden Cost Trap:**
  * CloudWatch Logs charges **`$0.50 per GB` ingested** (plus KMS & storage), and Datadog charges per million log events indexed. If a Lambda logs 8 verbose JSON lines per invocation (start, step 1, step 2, token fetched, mapping applied, HTTP sent, done), log ingestion costs **more than the Lambda compute itself**!
* **The Optimization:**
  * **Canonical Single-Line Summary Log Pattern:** On the happy path (`200 OK`), each Lambda emits **1 single structured JSON summary line** (which simultaneously serves as the **CloudWatch EMF metric payload**!).
  * Detailed step-by-step logs are emitted at `DEBUG` level (enabled only in `development` via `LOG_LEVEL = "DEBUG"`, and set to `LOG_LEVEL = "INFO"` in `staging`, `production`, and `production-dr`).
* **Impact:**
  * Cuts CloudWatch Logs and Datadog log volume by **`75%–85%`** while retaining 100% of business metrics, correlation IDs, and error stack traces!

---

### 💡 Optimization 7.3 (Maintenance & Alert Noise): Disable `dynamodb_conditional_write_requests_to_many_failed` on `oauth-token-cache` and `form-submits`

* **Why This Matters:**
  * In `manifests/3032/3032.yaml`, Day-0's `dynamodb(0.18.0)` module includes an alert `dynamodb_conditional_write_requests_to_many_failed`.
  * Remember how our **Forward-Only Token Cache (`oauth-token-cache`)** and **Option 3A Idempotent Reconciler** work: they intentionally use `ConditionExpression` (`expires_at < :new_exp` or `#status IN (:pending, :partial)`) as a normal concurrency guard! When two Lambdas refresh a token at the same millisecond, the slower one gets a `ConditionalCheckFailedException` and safely ignores it.
  * If `dynamodb_conditional_write_requests_to_many_failed` is left `active: true`, every normal concurrent token refresh will trigger a **false-positive Datadog alarm**!
* **The Optimization:**
  * Set `dynamodb_conditional_write_requests_to_many_failed: active: false` in `3032.yaml` (already applied in our `day0-observability/manifests/3032/3032.yaml`!).

---

### 💡 Optimization 7.4 (Cost — CloudWatch EMF High-Cardinality Dimension Guardrail)

* **The Hidden Cost Trap:**
  * Every unique combination of CloudWatch EMF Dimensions creates a separate billable CloudWatch Custom Metric (`$0.30 per metric / month`).
  * If someone accidentally puts `SubmissionId`, `CorrelationId`, or `Email` inside the EMF `Dimensions` array, 10,000 submissions would create 10,000 custom metrics (`$3,000/month` bill shock!).
* **The Optimization:**
  * Strictly bound EMF `Dimensions` to low-cardinality enums only:
    * `Stage` (`4` values)
    * `Region` (`2` values)
    * `Adapter` / `Provider` (`3` values: `ccm`, `ses`, `salesforce` / `okta`)
    * `FormType` (`~15` registered values from `forms-registry.json` — never raw unvalidated user input!)
  * High-cardinality fields (`submission_id`, `correlation_id`, `event_id`) remain top-level JSON attributes in the same EMF log payload (searchable for free in CloudWatch Logs Insights and Datadog Logs, but **never** placed inside `_aws.CloudWatchMetrics.Dimensions`).

---

### 💡 Optimization 7.5 (Resilience & Maintenance): Automated Monthly/Quarterly DR Reconciler `dry_run` Smoke Test

* **The Maintenance Risk:**
  * DR runbooks that are only tested once a year often drift.
* **The Optimization:**
  * Because our **Option 3A DR Reconciler** (`{"action": "DR_RECONCILE_PENDING", "lookback_minutes": 15, "dry_run": true}`) and our **Adapter `dry_run` Mode (Opt 6.5)** are completely non-mutating when `dry_run = true`, operators (or a scheduled CI job) can invoke `DR_RECONCILE_PENDING` with `dry_run: true` in `production-dr` (`eu-west-1`) anytime to verify that `DescribeStream` and `GetRecords` on the replica stream are healthy and returning `200 OK`.
