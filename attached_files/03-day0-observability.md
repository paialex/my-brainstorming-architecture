# 03 — Day-0 Observability & Datadog Reference (`AppID 3032` / `APP7788`)

> **Scope:** Consolidated, deduplicated reference for onboarding AppID `3032` (`digitalcontent`) onto the BNC Day-0 Observability Platform (`NBC-Community/observability-day0-manifests`, owned by `APP7788`), combining the complete platform specification with live repository patterns.

---

## 1. How the Day-0 Platform Works

- **Repository:** `NBC-Community/observability-day0-manifests` (currently `manifests/3032/` does **not** exist on `main` or any open PR — greenfield onboarding).
- **Generator Engine:** Python `3.14` CLI package `nbc_digitalretail_observability_day0_gitops==0.11.1`.
- **Two-Stage GitOps Workflow:**
  1. **Manifest Stage:** Team `3032` authors `manifests/3032/3032.yaml` (plus optional custom `.tf` files under `manifests/3032/{nonprod,prod}/*.tf`).
  2. **Generation Stage (`pr-ValidateAndGenerate.yaml`):** Validates the YAML against `ManifestValidator` and renders Terraform modules into `terraform/3032/nonprod/**` and `terraform/3032/prod/**`, committing them back to the PR branch.
  3. **Deployment Stage (`pr-PlanAndApply.yaml`):** Runs `terraform plan` (and `apply` on merge to `main`) against two Datadog organizations using S3 state backend `7788-prod-CannotBeDeleted-day0-tfstate` (`ca-central-1`).
- **Two Target Datadog Organizations:**
  - **`nonprod` (`https://bnc-npr.datadoghq.com`):** Receives all environments matching `^(development|staging)(_[a-zA-Z0-9]+)?$`.
  - **`prod` (`https://bnc-pr.datadoghq.com`):** Receives all environments matching `^(production)(_[a-zA-Z0-9]+)?$`.
- **Automatic Vault API Key Provisioning (`app.vault`):**
  - Day-0 automatically generates a Datadog API Key per Datadog org (`datadog_api_key.this`) and writes it into HashiCorp Vault (`vault-aws.prd.bngf.local`) at:
    - Non-Prod key: `secret/applications/3032/production/production/provided/7788/nonprod/datadog`
    - Prod key: `secret/applications/3032/production/production/provided/7788/prod/datadog`

---

## 2. Division of Responsibilities: Day-0 Repo vs. `digitalcontent-aws-infrastructure`

| Capability | Owned by `observability-day0-manifests` (`3032.yaml` + custom `.tf`) | Owned by `digitalcontent-aws-infrastructure` (`02-storage`, `03-compute`, `04-api`) |
|---|---|---|
| **Datadog Monitors & Thresholds** | ✅ Generated via `aws-lambda-service`, `aws-lambda-tenant`, `dynamodb`, and custom `.tf` | ❌ Not in AWS repo |
| **ServiceNow & MS Teams Routing** | ✅ Configured in `3032.yaml` (`support_group: SUPPORT-AEM`, `notifications`) | ❌ Not in AWS repo |
| **Software Catalog v3 & Downtimes** | ✅ Generated from `3032.yaml` | ❌ Not in AWS repo |
| **Datadog API Key Generation** | ✅ Provisioned & stored in Vault by Day-0 | 🔗 Consumed by Lambdas at runtime/deploy-time |
| **Mandatory 6 AWS Resource Tags** | 🔍 Enforced by `aws_lambda_tagging_standard` monitor | ✅ **Must be applied in `terraform/modules/tags/main.tf`** |
| **Datadog Lambda Extension & `dd-trace`** | ❌ Not installed by Day-0 | ✅ **Must be passed via `layers` + `DD_*` env vars on `terraform-aws-lambda`** |
| **Structured JSON Logs & EMF Metrics** | 🔍 Queried by Datadog | ✅ **Must set `logging_log_format = "JSON"` on all 7 Lambdas** |

---

## 3. Critical Rules, Validators & Traps for `3032`

### 3.1 The 6 Mandatory Lambda Tags (`aws_lambda_tagging_standard` in `aws-lambda-service v0.7.0`)
Every Lambda in `3032` **must** carry all 6 of these AWS tags, or the Day-0 compliance monitor fires immediately:
1. `service` = `"digitalcontent"`
2. `env` = `"development"` | `"staging"` | `"production"` | **`"production_dr"`**
3. `version` = `"1.0.0"` (semver `^\d+\.\d+\.\d+`)
4. `bnc_applicationid` = `"3032"`
5. `bnc_name` = `"digitalcontent"` (or per-Lambda `"${region}-${function_name}-lambda"` injected by LZ2 `terraform-aws-lambda`)
6. `bnc_support_group` = `"SUPPORT-AEM"` (or `"WebInfo Support"` injected from `bnc_support` by LZ2 `terraform-aws-lambda`)

### 3.2 Trap 1 — `production-dr` Hyphen vs. `production_dr` Underscore
- Day-0's `ENV_VALIDATOR` regex is strictly `^(development|staging|production)(_[a-zA-Z0-9]+)?$`.
- Hyphens (`production-dr`) are **rejected** by the YAML validator and cause DR resources in `eu-west-1` to fail `aws_lambda_tagging_standard` and vanish from `env:production_dr` monitors.
- **Fix in `digitalcontent-aws-infrastructure` (`terraform/modules/tags/main.tf`):**
  ```hcl
  env = replace(var.stage, "-", "_")
  ```

### 3.3 Trap 2 — DynamoDB `PAY_PER_REQUEST` Capacity Alerts Default to `ON` (`dynamodb v0.18.0`)
- All 4 DynamoDB tables in `3032` use `billing_mode = "PAY_PER_REQUEST"` (On-Demand).
- However, Day-0's `dynamodb(0.18.0)` module enables `dynamodb_read_capacity_higher_than_expected` and `dynamodb_write_capacity_higher_than_expected` **by default**, which divide consumed capacity by `provisioned_read_capacity_units` and evaluate to permanent `NO DATA` alerts on On-Demand tables!
- **Fix in `manifests/3032/3032.yaml`:** Explicitly set both to `active: false` on every table:
  ```yaml
  dynamodb(0.18.0):
    filter_by_additional_tags_for_all_services:
      - bnc_applicationid:3032
    alerts:
      dynamodb_latency_higher_than_expected:
        active: true
      dynamodb_read_capacity_higher_than_expected:
        active: false
      dynamodb_write_capacity_higher_than_expected:
        active: false
      dynamodb_conditional_write_requests_to_many_failed:
        active: true
      dynamodb_replication_latency_higher_than_expected:
        active: true # true on submits Global Table in prod; false on regional cache tables
  ```

### 3.4 Trap 3 — Missing Built-In Modules for API Gateway v2, SQS & Step Functions
- In the `APP7788` module catalog:
  - There is **no `aws-apigateway` module** at all.
  - `aws-sqs` and `aws-step-function` exist as repositories on Bitbucket (`git.bnc.ca/projects/APP7788`) but have **zero published `v*` release tags**, so referencing them in `3032.yaml` fails generator validation.
- **Solution (Verified in `observability-day0-manifests`):** Place custom Terraform monitor files inside `manifests/3032/nonprod/*.tf` and `manifests/3032/prod/*.tf`. Two verified repo styles exist:
  - **Style A (Raw `datadog_monitor` resource, used by AppID `4007` and `8062`):** Full control over `query`, `monitor_thresholds`, `notify_no_data`, and `tags` (`day0:true`, `bnc_applicationid:3032`, `service:digitalcontent`, `env:...`).
  - **Style B (Wrapping `git::https://git.bnc.ca/scm/app7788/7788-observability-modules-base?ref=v1.8.1`, used by AppID `5635`):** Automatically wires ServiceNow incident tags (`tag_service_now_assigned_group`, `tag_service_now_impact`) and notification formatting.
- **Important Custom `.tf` Rule:** Never declare `terraform {}` or `provider "datadog" {}` blocks inside `manifests/3032/{nonprod,prod}/*.tf` — the Day-0 generator already emits `providers.tf` in the output folder and duplicate declarations break `terraform validate`.

---

## 4. Reference Blueprint for `manifests/3032/3032.yaml`

Based on live production manifests in `observability-day0-manifests` (such as `3515.yaml`):
- **Global Service-Level Lambda Monitors (`aws-lambda-service(0.7.0)`):** Placed under `services: ALL: modules:` (or `services: digitalcontent: modules:`) with `filter_by_additional_tags_for_all_services: ["bnc_applicationid:3032"]`. Automatically provisions:
  - `aws_lambda_tagging_standard`
  - `aws_lambda_error_rate`
  - `aws_lambda_throttles`
  - `aws_lambda_duration_p99`
  - `aws_lambda_concurrent_executions`
  - `aws_lambda_cold_start_ratio`
  - `aws_lambda_iterator_age` (critical for `stream-processor` consuming the `submits` DynamoDB Stream!)
- **Per-Function Overrides (`aws-lambda-tenant(0.10.0)`):** Placed under `tenants: digitalcontent-<stage>-compute-<fn>: modules:` when specific functions need custom thresholds (e.g., `product-catalog-populator` has `reserved_concurrent_executions = 1` and a 600s timeout, so `aws_lambda_throttle` can be tuned or disabled if expected).
