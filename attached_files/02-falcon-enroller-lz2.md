# 02 — Falcon Platform, Enroller Manifests & LZ2 Catalog Reference (`AppID 3032`)

> **Scope:** Consolidated reference for `NBC-Community/enroller-manifests` (IAM Permissions Boundaries & Firewall-as-Code Security Groups for AppID `3032`) and the `NBC-IaC` Falcon LZ2 Terraform Module Catalog.

---

## 1. Enroller Context (`enroller/3032.yaml`)

- **Application:** `APP3032 - Adobe Experience Manager (AEM)` (`metadata.labels.workspace: digitalcontent`).
- **Regions:** `ca-central-1` (Primary), `eu-west-1` (DR).
- **Shared VPC:** `shared-1`.
- **Enrolled `cloud_platform_management.services`:**
  ```text
  api_gateway, batch_and_stream_data_processing, certificate_manager, data_archive,
  data_query, dns, etl, function_as_a_service, kms, monitoring, object_storage,
  persistent_storage, secrets_manager, systems_manager, sql, stream_processor,
  threat_detection, virtual_machine, event_bus
  ```
- **Important Enroller Gotchas:**
  1. **Provisioning SLA:** Changes to `NBC-Community/enroller-manifests` require a separate PR and have a multi-day provisioning SLA.
  2. **Service Key Rendering Mismatch:** `3032LambdaExecutionBoundary` defines blocks under `email:` (`ses:SendEmail`) and `events:` (`events:EnableRule/DisableRule`), whereas `enroller/3032.yaml` enrolls `event_bus` (not `events`) and does not list `email`. Verify rendered IAM boundary policies in AWS if relying on those blocks.
  3. **ACM Certificate Hostnames:** Before using `terraform-aws-acm-certificate-automation`, `secret_management.certificate_hostnames` must be added to `enroller/3032.yaml`.

---

## 2. IAM Permissions Boundary (`3032LambdaExecutionBoundary`)

- **File:** `permissions-as-code/permissions/3032/policies/boundaries.yaml` (lines 253–479).
- **ARN:** `arn:aws:iam::${account_id}:policy/3032LambdaExecutionBoundary` (attached to every Lambda role in `3032`).
- **Default Inherited Boundaries:** `inherited_from_default: true` is set, meaning standard default boundaries (such as `LambdaExecutionBoundary`, `DatadogBoundary`, `DynamoDbBoundary`) also exist in the account.

### 2.1 Service-by-Service Permission Matrix under `3032LambdaExecutionBoundary`
*(Note: A permissions boundary is a hard ceiling. Any action not listed below is implicitly denied even if granted in `role.tf`.)*

| AWS Service | Status | Allowed Actions & Resource Constraints | Explicitly Missing / Blocked Actions |
|---|---|---|---|
| **DynamoDB** (`persistent_storage`) | ✅ **Allowed (Core Ops)** | `PutItem`, `GetItem`, `UpdateItem`, `DeleteItem`, `Query`, `BatchWriteItem`, `BatchGetItem`, `DescribeStream`, `GetRecords`, `GetShardIterator`, `ListStreams` on `arn:aws:dynamodb:*:{{account_id}}:table/*` and `.../stream/*` | ❌ **`dynamodb:Scan`**, `DescribeTable`, `TransactWriteItems`, `TransactGetItems`, `ConditionCheckItem` |
| **Lambda** (`function_as_a_service`) | ✅ **Allowed** | `lambda:InvokeFunction`, `lambda:InvokeAsync`, `lambda:GetFunctionConfiguration` on `arn:aws:lambda:*:{{account_id}}:function:*` | ❌ Cross-account invocation |
| **KMS** (`kms` & `persistent_storage`) | ✅ **Allowed** | `kms:Decrypt`, `kms:Encrypt`, `kms:GenerateDataKey`, `kms:DescribeKey` on own-account keys (`{{account_id}}`) **AND** Central KMS accounts **`428043142470`** (NPR) and **`526062930638`** (PRD) | ❌ `CreateGrant`, `Sign`, `Verify`, `ReEncrypt*` |
| **STS (Vault Auth)** (`secrets_manager`) | ✅ **Allowed (Scoped)** | `sts:AssumeRole`, `sts:SetSourceIdentity` on **`arn:aws:iam::{{account_id}}:role/SecretManagementAccess` ONLY** | ❌ Assuming any other IAM role |
| **SQS & SNS** (`stream_processor`) | ✅ **Allowed** | `sqs:*Message*` (`SendMessage`, `ReceiveMessage`, `DeleteMessage`, etc.), `sqs:GetQueue*`, `sqs:SetQueueAttributes` on `arn:aws:sqs:*:{{account_id}}:*`; `sqs:List*` on `*`; `sns:Publish` on `arn:aws:sns:*:{{account_id}}:*` | ❌ `CreateQueue`, `DeleteQueue`, `PurgeQueue` |
| **S3** (`object_storage`) | ✅ **Allowed (Object R/W)** | `s3:AbortMultipartUpload`, `s3:*Object*`, `s3:Describe*`, `s3:Get*`, `s3:List*` on `Resource: "*"` | ❌ Bucket admin (`CreateBucket`, `PutBucketPolicy`) |
| **CloudWatch Logs** (`monitoring`) | ✅ **Allowed** | `logs:Create*`, `Delete*`, `Describe*`, `Filter*`, `Get*`, `List*`, `Put*`, `Update*` on `"*"` | ❌ `logs:StartQuery` |
| **CloudWatch Metrics/Alarms** (`monitoring`) | 🟡 **Alarms Only** | `cloudwatch:PutMetricAlarm`, `DescribeAlarms`, `DisableAlarmActions`, `EnableAlarmActions` on `alarm:*`; `List*`, `GetMetricData` | ❌ **`cloudwatch:PutMetricData`** (use EMF JSON logs instead of `PutMetricData` API!) |
| **Secrets Manager** (`secrets_manager`) | ✅ **Allowed** | `secretsmanager:GetSecretValue` on `arn:aws:secretsmanager:*:{{account_id}}:secret:*` | ❌ Cross-account secrets |
| **Step Functions** (`states`) | 🔴 **Blocked in `3032LambdaExecutionBoundary`** | None in `3032LambdaExecutionBoundary`. *(However, the inherited default `LambdaExecutionBoundary` DOES allow `states:*Execution`, `states:Describe*`, `states:List*`, `states:SendTask*`!)* | ❌ `states:StartExecution` unless added to `3032LambdaExecutionBoundary` or role uses `LambdaExecutionBoundary` |
| **EventBridge** (`events`) | 🟠 **Rules Only** | `events:EnableRule`, `events:DisableRule` on `"*"` | ❌ **`events:PutEvents`** |
| **SES** (`email`) | 🟠 **`SendEmail` Only** | `ses:SendEmail` on `"*"` (Note: `ses-email-sender` uses Vault IAM user keys instead of execution role, so it is unaffected by this boundary) | ❌ `SendRawEmail`, `SendTemplatedEmail` |

---

## 3. Firewall-as-Code / Security Groups (`3032-nbc.yaml`)

- **Files:**
  - Non-Prod: `firewall-as-code/manifests/3032/npr/3032-nbc.yaml` $\rightarrow$ defines **`digitalcontent-3032-sgr-npr-lambda`**
  - Prod: `firewall-as-code/manifests/3032/prd/3032-nbc.yaml` $\rightarrow$ defines **`digitalcontent-3032-sgr-prd-lambda`**
- **Ingress Rules:** `0` (strictly egress-only).

### 3.1 Egress Rules on `digitalcontent-3032-sgr-{npr,prd}-lambda`
| # | Rule / Alias | Protocol / Port | Destination & Architectural Impact |
|---|---|---|---|
| 1 | `vpc_endpoint_gateway_dynamodb` | `tcp/443` | DynamoDB Gateway VPC Endpoint prefix list (`pl-4ea54027` in `ca-central-1`, `pl-6fa54006` in `eu-west-1`). |
| 2 | `vpc_endpoint_interface` | `tcp/443` | Shared VPC Interface Endpoint Security Group (`sg-090113f4819e80e7f` in NPR, `sg-0118e1bfde17a0179` in PRD). Covers **KMS, STS, Lambda, SQS, SNS, Logs, SSM, S3-interface, Secrets Manager**. |
| 3 | `vault` | `tcp/443` | HashiCorp Vault clusters (`vault-aws-nonprod.res.bngf.local` in NPR, `vault-aws.prd.bngf.local` in PRD) across `ca-central-1` and `eu-west-1`. |
| 4 | `direct2Internet` | `tcp/443` | All 31 public IPv4 CIDR blocks (all non-RFC1918 internet IPs), routed through the **Checkpoint / CloudGuard Firewall** (where TLS is re-signed with `bnc-root-ca-g2` and **FQDN allow-listing** is enforced). |
| 5 | Custom Egress (`8275`) | `tcp/443` | Product Directory API (`8275`) in `SHARED-2` VPC (`10.54.0.0/19`, `10.54.32.0/20` in NPR; `10.52.0.0/19`, `10.52.32.0/20` in PRD, plus `eu-west-1` equivalents). |

### 3.2 Reachability Matrix for `03-compute` Outbound Calls
- **Google reCAPTCHA (`https://www.google.com/recaptcha/api/siteverify`):**
  - **SG Level:** ✅ **Allowed** via `direct2Internet` (`tcp/443` to public IPv4). No change to `3032-nbc.yaml` is needed!
  - **Checkpoint Firewall Level:** Requires **Checkpoint URL/FQDN allow-list** for `www.google.com` / `recaptcha.net` and `bnc-root-ca-g2` trusted in the Lambda's SSL context.
- **Okta, CCM (`5712`), Salesforce (`2732`), SES (`6400`):**
  - Public endpoints (Salesforce, AWS SES public endpoint, or public Okta) traverse `direct2Internet` + Checkpoint.
  - If Okta (`sys-pp.bnc.ca` / `sys.bnc.ca`) or CCM (`marketing*.apis.bnc.ca`) resolve to internal RFC1918 (`10.x`) addresses in `shared-1`, the `okta` alias or custom internal CIDRs must be present in `3032-nbc.yaml`.

---

## 4. Falcon LZ2 Terraform Module Catalog (`NBC-IaC`)

- **Registry Pattern:** `artifacts.bnc.ca/nbc-terraform__nbc-iac/<module-name>/aws` (authenticated via env var `TF_TOKEN_artifacts_bnc_ca`).

### 4.1 Modules Currently Used in `digitalcontent-aws-infrastructure`
1. **`terraform-aws-lambda/aws` (Repo pins `10.1.0`; latest is `11.0.0`):**
   - Wraps `terraform-aws-modules/lambda/aws` (`8.8.0`), auto-creates CloudWatch Log Group (`cloudwatch_logs_retention_in_days`), attaches VPC subnets & `security_group_names`, configures central KMS, and wires the Vault Lambda Extension (`enable_vault_integration = true`, `vault_addr`).
   - **Datadog Support:** **No built-in `enable_datadog` variable exists in `10.1.0` or `11.0.0`.** It automatically injects tags `bnc_support_group = var.tags.bnc_support` and `bnc_name = "${var.region}-${function_name}-lambda"`. To attach Datadog layers and `DD_*` env vars, pass them via standard pass-through inputs `layers = [...]` and `environment_variables = {...}`.
   - **Note on `11.0.0` Breaking Change:** `v11.0.0` removes the `version` tag validation and adds mandatory `bnc_subenvironment` (`prd|pp|tst|dev|tu|ti|ta|sbx`), while `iam-role` `6.2.0` and `dynamodb-table` `12.0.0`/`13.0.0` still require `version`. Keep `10.1.0` or pass a split tag map if upgrading.
2. **`terraform-aws-dynamodb-table/aws` (Repo pins `12.0.0`; latest is `13.0.0`):**
   - Requires `providers = { aws = aws, aws.replica = aws.replica }`, `name`, `region`, `tags`, and `backup_policy` (`b1_no_rep` for non-replicated/cache tables, `b2` for prod `submits`).
   - Setting `replica_enabled = true` automatically provisions the Global Table replica in `eu-west-1` with central KMS.
3. **`terraform-aws-iam-role/aws` (Repo pins `6.2.0` — latest):**
   - Enforces `permissions_boundary_arn = "arn:aws:iam::${var.account_id}:policy/3032LambdaExecutionBoundary"`.

### 4.2 Additional LZ2 Modules for Edge, DNS, Certificates & Storage
1. **`terraform-aws-acm-certificate-automation/aws` (Latest `v4.3.1`):**
   - **Purpose:** Generates an RSA-2048 private key + CSR (`CN = var.common_name`, `dns_names = var.alt_names`), signs it via HashiCorp Vault PKI (`backend = "certificate/"`, role `application-3032-tls`), imports it into `aws_acm_certificate`, and deploys an EventBridge-triggered renewal Lambda (`DaysToExpiry < 7`)!
   - **Scope:** Designed for internal BNC PKI domains (`*.3032.{npr,prd}.aws.bngf.local`).
   - **Prerequisites for `3032`:** Add `secret_management.certificate_hostnames` in `enroller/3032.yaml` and add the `nexus` alias to the cert-automation Lambda SG.
2. **`terraform-aws-route53/aws` (Latest `v3.5.0`):**
   - Looks up existing private/public hosted zones (`zone_name = "3032.prd.aws.bngf.local"`, `private_zone = true`) and creates `aws_route53_record`.
   - **Important Limitation:** Does **not** create `aws_route53_health_check` (must be created as a raw resource alongside the module) and does **not** expose `failover_routing_policy` blocks. For Active-Passive DR failover records (`PRIMARY` / `SECONDARY`), use raw `aws_route53_record` resources alongside `aws_route53_health_check`.
3. **`terraform-aws-s3-bucket/aws` (Latest `v15.0.0`):**
   - Creates S3 buckets with shared central KMS (`kms_shared_enabled = true`), versioning, access logging, and optional cross-region replication. Ideal for the API Gateway mTLS `truststore.pem` bucket.
4. **`terraform-aws-api-gateway/aws` (`v3.0.0`):**
   - **Do NOT use:** Supports REST API v1 only, pinned to legacy AWS provider `~> 4.24`. Hand-rolled `aws_apigatewayv2_*` in `terraform/modules/api/main.tf` remains the correct choice for HTTP API v2.
