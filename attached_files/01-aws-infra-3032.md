# 01 — AWS Infrastructure Reference (`digitalcontent-aws-infrastructure` / AppID `3032`)

> **Scope:** Consolidated, deduplicated technical reference for the `digitalcontent-aws-infrastructure` repository (AppID `3032`, service `digitalcontent`).
> **Note on Scope:** Temporary skeleton code (`handler.py`, `stream_processor.py`) and legacy ADRs are excluded from architectural constraints, as the ingestion and orchestration layers are being designed from scratch. The `product-catalog-populator` (`8275`) service is documented briefly in inventory and isolated as a separate non-form track.

---

## 1. Governance, Repository Structure & CI/CD

### 1.1 Governance & Toolchain
| Property | Value |
|---|---|
| **Application ID** | `3032` (`digitalcontent` / AEM) |
| **Terraform Version** | `1.14.8` (strictly pinned) |
| **Providers** | `hashicorp/aws ~> 6.0`, `hashicorp/archive ~> 2.0`, `hashicorp/vault ~> 5.0` |
| **State Backend** | Terraform Cloud (`bnc-prod` org, project `digitalcontent-infra`) |
| **Workspace Pattern** | `digitalcontent-infra-<npr|prd>-<component>-<stage>` (16 workspaces = 4 components × 4 stages) |
| **Resource Naming Prefix** | `digitalcontent-${stage}-${component_short}` (e.g., `digitalcontent-production-compute-...`) |
| **Versioning & CI** | Conventional Commits + Release Please (`vX.Y.Z`), `mise` + `pre-commit` + `tflint` + `tfupdate` |

### 1.2 Directory Architecture (Wrapper vs. Pure Module Contract)
```text
terraform/
├── modules/{tags,storage,compute,api}/      # Pure reusable modules (no remote_state, no archive_file, no Vault data reads)
├── 02-storage/<environment>/<stage>/        # Deployable wrapper stacks (DynamoDB tables)
├── 03-compute/<environment>/<stage>/        # Deployable wrapper stacks (Lambdas, IAM roles, ESM, Vault/KMS wiring)
├── 04-api/<environment>/<stage>/            # Deployable wrapper stacks (API Gateway v2 HTTP API)
├── 99-util/<environment>/<stage>/           # Reserved utility workspace (currently only calls module "tags")
├── 03-compute/src/                          # Python 3.14 Lambda source files (packaged as single-file .zip via archive_file)
├── 03-compute/tests/                        # Offline pytest unit test suite
└── test-data/                               # JSON payload fixtures per Lambda
```
- **Architectural Rule:**
  - **Modules (`terraform/modules/*`) are pure:** All stage-specific values are passed via variables.
  - **Wrappers (`terraform/<component>/<env>/<stage>/`) are impure:** There are **no `.tfvars` files and no Terragrunt**. Each stage is a separate directory whose `locals.tf` holds the stage configuration, and whose `main.tf` owns `data "terraform_remote_state"`, `data "archive_file"`, and deploy-time Vault `ephemeral` / `data` reads.
- **Component Dependency Chain:** `02-storage` $\rightarrow$ `03-compute` $\rightarrow$ `04-api` (coupled via `data "terraform_remote_state"`).

### 1.3 Release & Promotion Pipeline (`.github/workflows/`)
- **`ci.yml`:** Runs `terraform fmt`, `validate`, `tflint` on PR and push to `main`.
- **`plan.yml`:** Plans `development` + `staging` on PRs; previews `staging` + `production` + `production-dr` on push to `main` (cumulative since last deployed tag).
- **`apply.yml`:**
  - Push to `main` $\rightarrow$ auto-applies `development`.
  - Tag `vX.Y.Z` $\rightarrow$ applies `staging` $\rightarrow$ `staging_release_gate` $\rightarrow$ manual approval per component wave (`02+99` $\rightarrow$ `03` $\rightarrow$ `04`) $\rightarrow$ `production` $\parallel$ `production-dr` in parallel.

---

## 2. Environment Matrix & Endpoints

### 2.1 Stage Configuration Matrix
| Property | `development` | `staging` | `production` | `production-dr` |
|---|---|---|---|---|
| **Environment Dir** | `non_production` | `non_production` | `production` | `production` |
| **TFC Prefix** | `npr` | `npr` | `prd` | `prd` |
| **AWS Account ID** | `205785239932` | `205785239932` | `624221753672` | `624221753672` |
| **Primary Region** | `ca-central-1` | `ca-central-1` | `ca-central-1` | **`eu-west-1`** |
| **Replica Provider** | `eu-west-1` | `eu-west-1` | `eu-west-1` | `ca-central-1` |
| **`backup_policy`** | `b1_no_rep` | `b1_no_rep` | **`b2`** | n/a (reads replica) |
| **`replica_enabled`** | `false` | `false` | **`true`** | `false` |
| **`enable_stream_consumer`** | `true` | `true` | `true` | **`true`** *(DR risk — must be gated!)* |
| **`enable_api`** | `true` | `true` | **`false`** | **`false`** |
| **Log Retention** | `14` days | `14` days | `30` days | `30` days |
| **Lambda Security Group** | `digitalcontent-3032-sgr-npr-lambda` | `digitalcontent-3032-sgr-npr-lambda` | `digitalcontent-3032-sgr-prd-lambda` | `digitalcontent-3032-sgr-prd-lambda` |
| **Private `subnet_ids`** | `subnet-05cd45adcd7d3906b`, `subnet-06e87b90d76de279b`, `subnet-06c832a339ca907c1` | same (`ca-central-1`) | prod `ca-central-1` subnets | `subnet-0948c252954f70c52`, `subnet-03780ba2c99badfda`, `subnet-0b54ee1a306bc4153` (`eu-west-1`) |

### 2.2 Service Endpoint Matrix
| Service | Non-Production (`development` / `staging`) | Production (`production` / `production-dr`) |
|---|---|---|
| **HashiCorp Vault** | `https://vault-aws-nonprod.res.bngf.local` | `https://vault-aws.prd.bngf.local` |
| **Okta OAuth2 Token URL** | `https://sys-pp.bnc.ca/oauth2/ausor48vg7KVinzMM0h7/v1/token` | `https://sys.bnc.ca/oauth2/aus3z13co8Jv8vUDk4x7/v1/token` |
| **CCM API (`5712`)** | `https://marketing-pp.apis.bnc.ca/client-communication` | `https://marketing.apis.bnc.ca/client-communication` |
| **Salesforce (`2732`)** | `https://bnc-service--ta.sandbox.my.salesforce.com` (`integration_user@bnc.ca.service.ta`) | `https://bnc-service.my.salesforce.com` (`vsdcasecreation@bnc.ca`) |
| **SES Sender (`6400`)** | `sa-3032-support-dev-aem@cloudbnc.ca` | `sa-3032-support-prod-aem@bnc.ca` |
| **Product Catalog (`8275`)** | `https://product-management-ti.apis.bnc.ca` | `https://product-management.apis.bnc.ca` |

---

## 3. Tagging Module (`terraform/modules/tags/main.tf`)

```hcl
locals {
  account_id = var.environment == "production" ? "624221753672" : "205785239932"
  lz2_tags = {
    bnc_exposure         = "private"
    bnc_applicationid    = "3032"
    bnc_email_support    = "SupportAEM@bnc.ca"
    bnc_support          = "WebInfo Support"
    bnc_owner            = "Michael Sarkissian"
    bnc_projectjira      = "REF"
    bnc_account_substage = "com"
    service              = "digitalcontent"
    version              = "1.0.0"
  }
  project_tags = { project = "digitalcontent", managed_by = "terraform" }
  env_tags = {
    environment     = var.environment
    stage           = var.stage
    component       = var.component
    bnc_environment = var.environment
    bnc_account     = local.account_id
    env             = var.stage
  }
}
```
### Tagging Action Items for Day-0 & LZ2 Compatibility:
1. **`env` tag for `production-dr`:** Currently `env = var.stage` outputs `"production-dr"` (with a hyphen), which fails Day-0's `ENV_VALIDATOR` regex (`^(development|staging|production)(_[a-zA-Z0-9]+)?$`). Must be changed to `env = replace(var.stage, "-", "_")` (`"production_dr"`).
2. **Missing Day-0 / ServiceNow tags:** `bnc_name` and `bnc_support_group` (e.g., `"SUPPORT-AEM"`) must be present in `lz2_tags` so non-LZ2-Lambda resources and Day-0 `aws_lambda_tagging_standard` (`v0.7.0`) pass compliance. (Note: LZ2 `terraform-aws-lambda` automatically injects `bnc_support_group = var.tags.bnc_support` and `bnc_name = "${var.region}-${function_name}-lambda"` on Lambdas, but adding defaults in `tags/main.tf` ensures consistency across all resources).

---

## 4. Security Architecture: KMS, IAM Roles & HashiCorp Vault

### 4.1 Two-Key Centralized KMS Architecture
1. **Key 1 — Central DynamoDB CMK:**
   - Owned by the central KMS account; resolved automatically by the LZ2 `terraform-aws-dynamodb-table` module.
   - Lambdas access DynamoDB using a customer-managed IAM policy (`${var.name_prefix}-lambda-kms-decrypt`) with `Resource = "*"` constrained by:
     ```hcl
     Condition = { StringEquals = { "kms:ViaService" = "dynamodb.${var.region}.amazonaws.com" } }
     ```
2. **Key 2 — Central Multi-Region Lambda CMK (`mrk_3032-{npr|prd}-com_lambda_<region>`):**
   - Owned by Central KMS accounts: **`428043142470` (non-prod)** and **`526062930638` (prod)**.
   - Looked up via `data "aws_kms_key" "lambda_central"`:
     ```hcl
     key_id = "arn:aws:kms:${var.region}:${local.central_kms_account}:alias/mrk_${var.tags.bnc_applicationid}-${local.central_kms_short_env}-${var.tags.bnc_account_substage}_lambda_${var.region}"
     ```
   - Used for **Deploy-Time Write-Only Fallback Credential Sealing (`aws_kms_ciphertext` with `plaintext_wo`)** bound to a specific function via `context = { LambdaFunctionName = local.function_name }`.

### 4.2 IAM Execution Roles & The 64-Character `CustomSecretManagement-` Rule
- Every Lambda role uses LZ2 `terraform-aws-iam-role/aws` (`v6.2.0`) and **must** attach the permissions boundary `arn:aws:iam::${var.account_id}:policy/3032LambdaExecutionBoundary`.
- **Vault STS Requirement:** The Vault Lambda Extension authenticates to Vault by calling `sts:AssumeRole` + `sts:SetSourceIdentity` on `arn:aws:iam::${var.account_id}:role/SecretManagementAccess`.
- **Naming Constraint:** The trust policy of `SecretManagementAccess` **only trusts IAM roles whose name starts with `CustomSecretManagement`**.
- **64-Character Budget:** Because `CustomSecretManagement-digitalcontent-production-dr-compute-` is **59 characters**, only **5 characters remain** for the per-Lambda role suffix:
  - Existing suffixes: `-okta`, `-ccm`, `-ses`, `-cat`, `-sft`.
  - Any new Vault-consuming Lambda (such as `submits-handler` reading reCAPTCHA secrets) **must** have its own dedicated role named `CustomSecretManagement-${var.name_prefix}-sub` (4-char suffix `-sub`).

### 4.3 Two-Plane HashiCorp Vault Integration & CloudGuard CA Bundle (`bnc-root-ca-g2`)
1. **Runtime Plane (Primary — Vault Lambda Extension `0.13.2`):**
   - Setting `enable_vault_integration = true` and `vault_addr = var.vault_addr` on LZ2 `terraform-aws-lambda` (`v10.1.0`) automatically attaches `arn:aws:lambda:<region>:<vault_account>:layer:vault_integration_0_13_2_<arch>:1` (`182764961870` non-prod / `135265473166` prod) and sets `VAULT_ADDR = "http://127.0.0.1:8200"`.
   - Python handlers read secrets via plain `urllib.request.urlopen(f"{os.environ['VAULT_ADDR']}/v1/{path}", timeout=2)` with zero external libraries. Passing header `X-Vault-Cache-Control: recache` bypasses the extension's in-memory cache (`VAULT_DEFAULT_CACHE_TTL = "15m"`) upon credential rotation.
2. **Deploy-Time Plane (Break-Glass KMS Fallback):**
   - Wrapper stacks read secrets ephemerally (`ephemeral "vault_kv_secret_v2"`) pinned to `data "vault_kv_secret"` metadata `current_version`, and seal them into `aws_kms_ciphertext` (`plaintext_wo`).
   - If Vault returns HTTP `5xx`, connection refusal, or timeout (`_VaultError(unreachable=True)`), the handler decrypts `*_FALLBACK_CREDENTIALS` via KMS (`EncryptionContext={"LambdaFunctionName": ...}`).
3. **CloudGuard Outbound HTTPS Inspection (`bnc-root-ca-g2`):**
   - Outbound HTTPS traffic from Private VPC subnets is re-signed by Checkpoint/CloudGuard using BNC's internal Root CA (`bnc-root-ca-g2`, stored in Vault at `secret/data/applications/3032/<env>/<stage>/ca-certificates`).
   - Wrappers package `bnc-root-ca-g2.pem` directly into the Lambda `.zip` via `data "archive_file"`, and handlers append `bnc-root-ca-g2` to the default public CA bundle (`ssl.create_default_context()` or `/tmp/ca_bundle.pem` for `boto3`) so both internal BNC endpoints and external SaaS endpoints (Google reCAPTCHA, Salesforce) validate cleanly even when Vault is down.

### 4.4 Vault Secret Paths Inventory
- `secret/data/applications/3032/<env>/<stage>/okta` $\rightarrow$ keys: `client_id`, `private_key` (raw base64 PKCS#8 DER)
- `secret/data/applications/3032/<env>/<stage>/ca-certificates` $\rightarrow$ key: `bnc-root-ca-g2` (PEM)
- `secret/data/applications/3032/<env>/<stage>/salesforce` $\rightarrow$ keys: `consumer_key`, `aem_sf_key` | `aem-sf-key` | `private_key`
- `secret/data/applications/3032/<env>/<stage>/provided/6400/ses/iam/iam-3032-<stage>-3032-mail[-dv]` $\rightarrow$ keys: `AccessKeyId`, `SecretAccessKey`
- `secret/data/applications/3032/production/production/provided/7788/{nonprod,prod}/datadog` $\rightarrow$ key: `api_key` (written by Day-0)

---

## 5. Layer `02-storage` — DynamoDB Tables

All tables use LZ2 `terraform-aws-dynamodb-table/aws` (`v12.0.0`) with `billing_mode = "PAY_PER_REQUEST"` and central KMS encryption.

| Table Name | PK (`hash_key`) | SK (`range_key`) | TTL | Stream | Global Table Replica | Created In |
|---|---|---|---|---|---|---|
| `digitalcontent-<stage>-storage-submits` | `id` (`S`) | — | — *(to add)* | `NEW_AND_OLD_IMAGES` | `true` in `production` (`ca-central-1` $\leftrightarrow$ `eu-west-1`) | All 4 stages (`data` lookup in `production-dr`) |
| `digitalcontent-<stage>-storage-okta-token-cache` | `scope` (`S`) | — | `ttl` | `false` | `false` (regional by design, `b1_no_rep`) | All 4 stages (inlined in `production-dr`) |
| `digitalcontent-<stage>-storage-product-catalog-cache` | `productDomain` (`S`) | `productCode` (`S`) | `ttl` | `false` | `false` (regional by design, `b1_no_rep`) | All 4 stages (inlined in `production-dr`) |
| `3032-npr-projects-injectors-configs` | `project_id` (`S`) | — | — | `false` | `var.replica_enabled` | **`staging` only** (`count = var.stage == "staging" ? 1 : 0`) |

- **Note on `3032-npr-projects-injectors-configs`:** Added in commit `9bf7b7c` (`REF-001`) with only `project_id` (`S`) declared, no outputs in `outputs.tf`, no IAM permissions in `role.tf`, and no JSON fixtures or Python consumers anywhere in the repo.
- **Stage-Agnostic 8-Output Contract:** Every `02-storage` stack (including `production-dr`) exports the exact same 8 outputs (`dynamodb_table_name`, `dynamodb_table_arn`, `dynamodb_stream_arn`, `dynamodb_kms_key_arn`, `dynamodb_okta_cache_table_name`, `dynamodb_okta_cache_table_arn`, `dynamodb_product_catalog_table_name`, `dynamodb_product_catalog_table_arn`).

---

## 6. Layer `03-compute` — Production Integration Lambda Contracts

All Lambdas run on **`python3.14`** inside Private VPC subnets and are packaged as single-file `.zip` archives using only Python's standard library + runtime `boto3`/`botocore`/`urllib3` (no `pip` dependencies or external layers). All return an envelope `{"statusCode": <int>, "body": "<json-string>"}`.

### 6.1 `ccm-email-sender` (`ccm_sender.py` — Sync `RequestResponse`, 60s, 256 MB)
- **Purpose:** Sends templated external emails via BNC Client Communication Management API (`5712`). Obtains OAuth2 token by invoking `okta-token-fetcher` with scope `"marketing:communication-management:create"`.
- **Input `event` Schema:**
  ```json
  {
    "contextId": "FormAEM_Generique",
    "contextValues": {
      "email": "user@example.com",
      "language": "EN",
      "emailSubject": "1. FormAEM_Generique (EN)",
      "clientFirstName": "John Doe",
      "formTitle": "FormAEM Registration",
      "welcomeText": "Welcome to our form!",
      "bannerText": "Important information here",
      "confirmation": "Your submission is confirmed",
      "nextStepText": "Proceed to the next step",
      "closingText": "Thank you for your registration"
    }
  }
  ```
  - **Validation Rules:** `contextId` (non-empty `str`), `contextValues` (non-empty `dict`), `contextValues.email` (matches `^[^@\s]+@[^@\s]+\.[^@\s]+$`), `contextValues.language` (non-empty `str`), and **every value inside `contextValues` MUST be a `str`** (ints/bools/nulls/dicts are rejected with `400`).
  - **Wire Transformation:** Lambda transforms `contextValues` dict into CCM's array format `[{"name": k, "value": v}, ...]` and posts with header `Content-Type: application/vnd.ca.bnc.marketing+json;version=v3`.
- **15 Supported CCM `contextId` Templates (from `test-data/ccm-email-sender/`):**
  1. `FormAEM_Generique`: `emailSubject`, `clientFirstName`, `formTitle`, `welcomeText`, `bannerText`, `confirmation`, `nextStepText`, `closingText`
  2. `FormAEM_AccuseReceptionSBIE`: `clientFirstName`, `emailSubject`, `confirmation`
  3. `FormAEM_ConfirmationAdhesionSBIE`: `clientFirstName`, `emailSubject`, `confirmation`
  4. `FormAEM_ConfirmationRDVCCIA`: `emailSubject`, `productName`, `givenName`, `companyName`, `confirmation`, `productAbbrvName`
  5. `FormAEM_ConfirmationCompteAuth`: `emailSubject`, `emailAccountType`, `emailAccountName`, `givenName`, `confirmation`, `accountName`
  6. `FormAEM_BilanFinancier`: `emailSubject`
  7. `FormAEM_ConfirmContactScrz`: `emailSubject`, `clientFirstName`, `confirmation`, `callback`
  8. `FormAEM_ConfirmCCEntreprise`: `emailSubject`, `productName`, `givenName`, `legalName`, `confirmation`
  9. `FormAEM_IndemHptcPartialFixe`: `emailSubject`, `fixedDropdown`, `fixedInterestRateString`, `initialLoanAmountPartialFixedString`, `payBackAmountPartialFixedString`, `termDatePickerFixed`, `termMonthsBoxFixed`, `shownRateInferiorString`, `shownRateSuperiorString`, `standardRateFixedString`, `resultBoxString`, `termTimeInferior`, `termTimeSuperior`, `montantFraisEmail`
  10. `FormAEM_IndemHptcPartialVariable`: `emailSubject`, `variableDropdown`, `initialLoanAmountPartialVariableString`, `payBackAmountPartialVariableString`, `standardRateVariableString`, `resultBoxString`, `montantFraisEmail`
  11. `FormAEM_IndemHptcTotalFixe`: `emailSubject`, `fixedDropdown`, `fixedInterestRateString`, `loanAmountTotalFixedString`, `termDatePickerFixed`, `termMonthsBoxFixed`, `shownRateInferiorString`, `shownRateSuperiorString`, `standardRateFixedString`, `resultBoxString`, `termTimeInferior`, `termTimeSuperiorEmailText`, `termTextSuperiorEmail`, `montantFraisEmail`
  12. `FormAEM_IndemHptcTotalVariable`: `emailSubject`, `variableDropdown`, `loanAmountTotalVariableString`, `standardRateVariableString`, `resultBoxString`, `montantFraisEmail`
  13. `FormAEM_ConfirmNA`: `emailSubject`, `givenName`, `confirmation`
  14. `FormAEM_ConfirmConsentement`: `givenName`, `emailSubject`
  15. `FormAEM_Hypotheque`: `formTitle`, `clientFirstName`, `welcomeText`, `extraWelcomeText`, `bannerText`, `emailSubject`, `confirmation`, `nextStepText`, `closingText`
- **Output Schema:**
  - **Success (`200`):** `{"statusCode": 200, "body": "{\"contextId\": \"FormAEM_Generique\", \"ccmStatusCode\": 202}"}` (CCM HTTP `202` is the **only** status treated as success).
  - **Errors:** `400` (payload validation error), `4xx` passthrough (if CCM returns 4xx; on `401` refreshes Okta token once via `rejected_token_sha256` and retries once), `502` (`OKTA token retrieval failed` or `CCM API call failed after 3 attempts`), `500` (`Internal server error` / init error).

### 6.2 `ses-email-sender` (`ses_sender.py` — Async `Event` or Sync, 30s, 256 MB, `arm64`, JSON logs)
- **Purpose:** Sends transactional emails via Central SES (`6400`) using IAM User credentials (`AccessKeyId`, `SecretAccessKey`) fetched from Vault (with KMS `plaintext_wo` fallback). Fixed `Source` from `SES_SENDER_EMAIL`.
- **Input `event` Schema:**
  ```json
  {
    "recipient": "client@example.com",
    "subject": "Votre relevé est disponible",
    "body": "Plain text body (optional if htmlBody present)",
    "htmlBody": "<p>HTML body (optional if body present)</p>"
  }
  ```
  - **Important:** Only `recipient` (single email string, **not** an array), `subject` (`str`), `body` (`str`), and `htmlBody` (`str`) are supported (at least one of `body` or `htmlBody` is required). Fields like `to`, `cc`, `bcc`, `replyTo`, `bodyText`, `bodyHtml` do **not** exist and unknown keys are ignored.
- **Output / Error Behavior:**
  - **Success (`200`):** `{"statusCode": 200, "body": "{\"messageId\": \"0100018f-...\"}"}`
  - **Caller Error (`400` — returned, never retried):** Invalid payload or SES caller-fault codes (`MessageRejected`, `InvalidParameterValue`, `MailFromDomainNotVerified`, `FromEmailAddressNotVerified`, `AccessDenied`).
  - **Infra / Auth Failure (RAISES `RuntimeError` or `SesError`):** On `InvalidClientTokenId` / `SignatureDoesNotMatch` / `UnrecognizedClientException`, performs one rate-limited (60s) Vault `recache` refresh (or KMS fallback) and retries once. If still failing or throttled/5xx, **raises an exception** so Lambda async invocation or caller retry machinery catches it.

### 6.3 `okta-token-fetcher` (`okta_fetcher.py` — Sync `RequestResponse`, 30s, 256 MB)
- **Purpose:** Mints OAuth2 `client_credentials` tokens via `private_key_jwt` (hand-rolled RS256 over PKCS#8 DER key from Vault) and caches them in `digitalcontent-<stage>-storage-okta-token-cache` (with 60s expiry buffer and conditional forward-only `expires_at` writes).
- **Input `event` Schema:**
  ```json
  {
    "scope": "marketing:communication-management:create",
    "rejected_token_sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
  }
  ```
  - `scope` (required `str`; space-separated multi-scope strings allowed if every token is in `_ALLOWED_SCOPES`).
  - `rejected_token_sha256` (optional 64-char lowercase hex SHA-256 of a rejected token; triggers cache bypass only if it matches the currently cached token's SHA-256).
- **All 9 Allowed Scopes (`_ALLOWED_SCOPES`):**
  1. `marketing:lead-capture:write`
  2. `marketing:communication-management:create`
  3. `system:ecm:documents:create`
  4. `system:ecm:documents:update`
  5. `system:ecm:documents:search`
  6. `crm:appointment:write`
  7. `system:mcp:individuals_base:read`
  8. `system:mcp:partycontacts:read`
  9. `product_management:product:read`
- **Output Schema:**
  - **Success (`200`):** `{"statusCode": 200, "body": "{\"access_token\": \"eyJ...\", \"token_type\": \"Bearer\", \"expires_in\": 3540, \"scope\": \"...\"}"}` (`expires_in` is dynamically recomputed as remaining seconds).
  - **Errors:** `400` (unsupported scope, invalid sha256, or Okta 4xx), `502` (Okta 5xx / retries exhausted), `500` (config/Vault failure).

### 6.4 `salesforce-token-fetcher` (`salesforce_token_fetcher.py` — Sync `RequestResponse`, 30s, 256 MB, `arm64`, JSON logs)
- **Purpose:** Mints Salesforce OAuth 2.0 JWT Bearer tokens (hand-rolled RS256 over PKCS#1/PKCS#8 PEM/DER key from Vault with KMS `plaintext_wo` fallback) and caches them in warm container memory (`time.monotonic()`, 900s TTL, 60s margin).
- **Input `event` Schema (3 Modes):**
  - `{}` $\rightarrow$ Normal mint (returns cached or fresh token).
  - `{"force_refresh": true}` $\rightarrow$ Bypasses in-memory token cache and mints a fresh token.
  - `{"verify": true}` $\rightarrow$ Health check: forces Vault `recache`, mints token, and returns redacted verification payload (`access_token_length` instead of `access_token`).
- **Output Schema:**
  - **Normal / Force-Refresh Success (`200`):**
    `{"statusCode": 200, "body": "{\"access_token\": \"00D...!AQ...\", \"instance_url\": \"https://bnc-service.my.salesforce.com\", \"token_type\": \"Bearer\", \"expires_in\": 900}"}`
  - **Normal Error (`500` / `502` / `503`):**
    `{"statusCode": 503, "body": "{\"error\": \"Salesforce token request failed\", \"retryable\": true}"}` (`retryable` is `true` **only** on `503` network/timeout/5xx errors; `false` on `500` config and `502` Salesforce 4xx errors).

---

## 7. Layer `04-api` — API Gateway HTTP API v2

- **Location:** `terraform/modules/api/main.tf` (70 lines of raw `aws_apigatewayv2_*` resources; no LZ2 module exists for HTTP API v2).
- **Current State:**
  - Defines `aws_apigatewayv2_api` (`protocol_type = "HTTP"`), `aws_apigatewayv2_integration` (`AWS_PROXY`, `payload_format_version = "2.0"`), single route `POST /submits`, stage `$default` (`auto_deploy = true`), JSON access logs to `/aws/apigateway/${var.name_prefix}`, and `aws_lambda_permission`.
  - Gated by `count = var.enable_api ? 1 : 0` (`true` in `development`/`staging`, **`false` in `production`/`production-dr`**).
  - **Currently Missing in Repo (Implemented in our Module 1 Blueprint):** Custom domain (`aws_apigatewayv2_domain_name`), ACM certificate, mTLS truststore, Route 53 records, `default_route_settings` throttling, and strict CORS origins (currently `allow_origins = ["*"]`).
