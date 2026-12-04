# Route 53, Custom Domain & DR Ingress — Agent Implementation Specification (`AppID 3032`)

> **Target Repository:** `NBC-DigitalRetail/digitalcontent-aws-infrastructure` (`origin/main` + `feat/REF-7550-...`)
> **Workspace Mode Note:** Reference blueprint and implementation specification only. Do **NOT** run `terraform apply`, `aws`, or deploy commands from this brainstorming workspace.
> **Handoff Baseline:** [`route53/corporate-handoff-2026-12-04.md`](./corporate-handoff-2026-12-04.md)
> **Scope:** Route 53 private zone DNS records, API Gateway HTTP API v2 Regional Custom Domain & API Mapping, S3 mTLS Truststore, ACM imported + ownership-verification certificate wiring, multi-region Active-Passive manual DR failover (`ca-central-1` <-> `eu-west-1`), and IAM boundary updates (`enroller-manifests`).

---

## 1. Executive Summary & Architectural Scope

This specification defines the **AWS Ingress, Custom Domain, Route 53 DNS, and DR Failover layer** (`terraform/02-storage` + `terraform/04-api`) shared by **`POST /submits`** (Form Submission Platform) and **`POST /catalog`** (Product Catalog API) in **`NBC-DigitalRetail/digitalcontent-aws-infrastructure`**.

### Confirmed Baseline Facts (from 2026-12-04 Corporate Handoff)

- **Shared API Gateway & Custom Domain:** `/catalog` shares the **same HTTP API v2** (`POST /submits` + `POST /catalog`), the **same Regional Custom Domain**, and the **same Route 53 origin record** per stage and region.
- **Authoritative Public Domain:** **`informational.apis.nbc.ca`** (plural **`apis`**, not `api`):
  - `development`: `informational-dev.apis.nbc.ca`
  - `staging`: `informational-stage.apis.nbc.ca`
  - `production` / `production-dr`: `informational.apis.nbc.ca`
  - No `qa` stage exists in the repository.
- **Repository Layers & Tooling:**
  - Terraform **`1.17.2`**, `hashicorp/aws ~> 6.0`.
  - Actual layers: `02-storage` -> `03-compute` -> `04-api` (no `01-foundation` layer).
  - Cross-layer wiring uses `terraform_remote_state` (`tfe` backend, org `bnc-prod`, project `digitalcontent-infra`) inside wrapper stacks only; `terraform/modules/*` remain pure.
  - **Only `02-storage`** defines a `replica` provider alias. **`04-api` has no cross-region alias** — `production` (`ca-central-1`) and `production-dr` (`eu-west-1`) are separate Terraform workspaces.
  - No corporate Route 53, ACM, or API Gateway modules exist in `artifacts.bnc.ca`; standard `hashicorp/aws` resources are used.
- **Nothing Built Today:** Zero `aws_route53_*`, `aws_acm_*`, `aws_apigatewayv2_domain_name`, `aws_apigatewayv2_api_mapping`, `aws_route53_health_check`, or mTLS truststore resources exist in Terraform or live in `npr` (`205785239932`).

---

## 2. Critical Pre-Implementation Decision Gates (Read Before Coding)

Three hard technical/governance constraints surfaced by comparing the handoff against AWS API Gateway and Route 53 service limits **must be resolved before `terraform apply`**:

### Gate 1 (CRITICAL AWS Constraint): Imported Cert + mTLS + `.bngf.local` Origin Domain

Verified AWS API Gateway HTTP API v2 documentation states:
> *"To use a certificate imported into ACM ... with mutual TLS, API Gateway needs an `ownershipVerificationCertificate` issued by ACM ... Public certificates issued by ACM are validated via DNS/email."*

**The Trap:**
1. Bank-issued certificates (`CERT0011686`, `CERT0011687`, `CERT0011688`) are **`IMPORTED`** into ACM (`REF-7583`).
2. Public ACM **cannot** issue an `ownership_verification_certificate` for a private `.local` domain such as `apis-dev.3032.npr.aws.bngf.local` (DNS validation requires a public ICANN TLD).
3. Furthermore, **F5 passthrough vs. F5 mTLS client cert** is mutually exclusive: if F5 runs in L4 TCP passthrough, F5 cannot terminate TLS or inject an NBC client certificate; it must run in **TLS re-encrypt** mode.

**Valid Architectural Resolutions (Choose ONE with Network + Security Teams):**

| Option | API GW Custom Domain Name | Route 53 Private Zone Record (`3032.*.aws.bngf.local`) | ACM Ownership Cert Needed? | mTLS on API GW? | F5 Requirement |
|---|---|---|---|---|---|
| **Pattern A (Recommended - Zero Cert Re-issuance)** | **`informational(-dev\|-stage).apis.nbc.ca`** (already a SAN on `CERT0011686/7/8`!) | `apis(-dev\|-stage).3032.{npr,prd}.aws.bngf.local` -> Alias `A` to API GW `target_domain_name` | **Yes** - ACM public DNS-validated cert for `informational(-dev\|-stage).apis.nbc.ca` | **Yes** (`TLS_1_2` + S3 truststore) | F5 resolves `apis*.3032.*.aws.bngf.local` to API GW IPs, runs in **re-encrypt** mode, presents NBC client cert, and preserves `Host` + **TLS SNI** = `informational(-dev\|-stage).apis.nbc.ca`. |
| **Pattern B1 (Public Origin TLD)** | `informational-origin.apis.nbc.ca` (per RDSW `2831920062`) | Not used (or delegated public/private zone for `informational-origin.apis.nbc.ca`) | **Yes** - ACM public cert for `informational-origin.apis.nbc.ca` | **Yes** | Requires new server certs + F5 pool reconfiguration. |
| **Pattern B2 (No API GW mTLS - Matches `REF-9225` Option A)** | `apis(-dev\|-stage).3032.{npr,prd}.aws.bngf.local` | `apis(-dev\|-stage).3032.{npr,prd}.aws.bngf.local` -> Alias `A` to API GW `target_domain_name` | **No** (`ownership_verification_certificate_arn` not required when mTLS is off) | **No** - relies on `X-BNC-Api-Key` Lambda Authorizer (`REF-7554`) + Akamai/F5 network isolation | Works with either F5 passthrough or re-encrypt; simpler, but drops F5-to-API-GW mTLS. |

> **Recommendation:** Confirm **Pattern A** with Network/Telecom (F5 re-encrypt preserving `Host` + SNI `informational*.apis.nbc.ca` while resolving DNS via `apis*.3032.*.aws.bngf.local`). Pattern A aligns simultaneously with `TGV-11276`, `CERT0011686/7/8` SANs, `REF-7583` (`ownership_verification_certificate`), and `REF-7584` (mTLS). The Terraform blueprints in Section 6 support **both Pattern A and Pattern B2** via feature flags (`enable_mtls`, `custom_domain_name`, `route53_record_name`).

---

### Gate 2 (BLOCKER): IAM Permissions Boundary in `enroller-manifests`

The handoff confirmed that `3032DisasterRecoveryBoundary` (`boundaries.yaml:632, 751-773`) grants `route53:ChangeResourceRecordSets`, `ListHostedZones*`, `ListHealthChecks`, and `ListResourceRecordSets`, **but is missing permissions required for Terraform to apply Route 53 records and health checks**:
- **Missing for records:** `route53:GetChange` (Terraform polls `GetChange` after `UPSERT`/`DELETE` until `INSYNC`), `route53:ChangeTagsForResource` (required if `default_tags` or `tags` are set on health checks).
- **Missing for health checks:** `route53:CreateHealthCheck`, `route53:GetHealthCheck`, `route53:GetHealthCheckStatus`, `route53:UpdateHealthCheck`, `route53:DeleteHealthCheck`.
- **Also verify for TFC apply role:** `acm:ImportCertificate`, `acm:RequestCertificate`, `acm:DescribeCertificate`, `acm:AddTagsToCertificate`, `s3:*` on truststore bucket, `cloudwatch:PutMetricAlarm` in `us-east-1` (for Route 53 health check alarms), and `sns:*` for alarm notifications.

---

### Gate 3 (DR, DNS & Path Verification)

1. **Private Zone VPC Association (`prd`):** Confirm `3032.prd.aws.bngf.local` is associated with **both** the `ca-central-1` and `eu-west-1` production VPCs, and confirm how F5 resolves `*.aws.bngf.local` (Route 53 Resolver Inbound Endpoints in **both** regions so a `ca-central-1` outage does not break DNS resolution for F5).
2. **Prod Certificate (`CERT0011688`):** Status is `wip`. Must be issued and imported into ACM in **both** `ca-central-1` and `eu-west-1` before prod cutover.
3. **Public Path Alignment:** Confirm whether Akamai forwards `/catalog` verbatim to `informational*.apis.nbc.ca/catalog` (matches `TGV-11276` and live dev `POST /catalog`), or rewrites `/informational/catalog` (RDSW `2831920062`).
4. **Non-Prod Public DNS:** Confirm `REQ0295038` / `RITM0520710` completion and Akamai Production vs. Staging activation (`IOC-13454`).

---

## 3. End-to-End Target Ingress & DR Architecture

```mermaid
flowchart LR
    subgraph Consumers["1. Consumers"]
        AEM["AEMaaCS OSGi Service\n(Server-to-Server POST /catalog)"]
        Browser["Browser Forms\n(POST /submits)"]
    end

    subgraph Edge["2. Edge & Corporate Perimeter"]
        Akamai["Akamai CDN & WAF\ninformational(-dev|-stage).apis.nbc.ca\nIP Allow List (/catalog) + WAF"]
        F5["Corporate F5 BIG-IP\nResolves apis(-dev|-stage).3032.*.aws.bngf.local\nTLS Re-Encrypt + Presents NBC Client Cert"]
    end

    subgraph DNS["3. Route 53 Private Hosted Zones"]
        R53["Core Network Private Zone\n3032.{npr,prd}.aws.bngf.local\nNon-Prod: Simple Alias\nProd: Failover Alias (inherits API GW TTL)"]
        HC["Route 53 Health Check (Global)\nType: CLOUDWATCH_METRIC\nWatches Sticky DR Control Alarm"]
    end

    subgraph Primary["4A. AWS Primary (ca-central-1)"]
        APIGW1["API Gateway HTTP API v2\nREGIONAL Custom Domain (TLS_1_2 + mTLS)\ndisable_execute_api_endpoint = true"]
        S3TS1[("S3 Truststore\nF5 Issuer PEM\n(Pinned Version)")]
        Routes1["$default Stage\nPOST /submits | POST /catalog\n+ X-BNC-Api-Key Authorizer"]
    end

    subgraph DR["4B. AWS DR Standby (eu-west-1)"]
        APIGW2["API Gateway HTTP API v2\nREGIONAL Custom Domain (TLS_1_2 + mTLS)\ndisable_execute_api_endpoint = true"]
        S3TS2[("S3 Truststore\nF5 Issuer PEM\n(Pinned Version)")]
        Routes2["$default Stage\nPOST /submits | POST /catalog\n+ X-BNC-Api-Key Authorizer"]
    end

    AEM & Browser -->|"HTTPS 443"| Akamai
    Akamai -->|"HTTPS 443"| F5
    F5 -.->|"DNS Lookup via Resolver"| R53
    HC -.->|"Evaluates PRIMARY"| R53
    F5 -->|"PRIMARY (Healthy)"| APIGW1
    F5 -.->|"SECONDARY (Failover)"| APIGW2
    APIGW1 --- S3TS1
    APIGW1 --> Routes1
    APIGW2 --- S3TS2
    APIGW2 --> Routes2
```

---

## 4. Authoritative Environment, DNS, Certificate & Custom Domain Matrix

| Stage | Account | Region | Public Akamai Host | Route 53 Private Zone | Route 53 Origin Record | API GW Custom Domain (Pattern A / B2) | Server Cert (`REF-8345`) | Live HTTP API ID | Routing Policy |
|---|---|---|---|---|---|---|---|---|---|
| `development` | `205785239932` | `ca-central-1` | `informational-dev.apis.nbc.ca` | `3032.npr.aws.bngf.local.` (`Z0182257306C4OU2PEACS`) | `apis-dev.3032.npr.aws.bngf.local` | `informational-dev.apis.nbc.ca` *(A)* or `apis-dev.3032.npr.aws.bngf.local` *(B2)* | `CERT0011686` (valid 2028-11-03) | `h6t2jsfnhe` | `SIMPLE` |
| `staging` | `205785239932` | `ca-central-1` | `informational-stage.apis.nbc.ca` | `3032.npr.aws.bngf.local.` (`Z0182257306C4OU2PEACS`) | `apis-stage.3032.npr.aws.bngf.local` | `informational-stage.apis.nbc.ca` *(A)* or `apis-stage.3032.npr.aws.bngf.local` *(B2)* | `CERT0011687` (valid 2028-11-03) | `3ihsw0xarb` | `SIMPLE` |
| `production` | `624221753672` | `ca-central-1` | `informational.apis.nbc.ca` | `3032.prd.aws.bngf.local.` *(lookup by name + VPC)* | `apis.3032.prd.aws.bngf.local` | `informational.apis.nbc.ca` *(A)* or `apis.3032.prd.aws.bngf.local` *(B2)* | `CERT0011688` *(wip)* | TBD (`enable_api=true`) | `FAILOVER` (`PRIMARY`) |
| `production-dr` | `624221753672` | `eu-west-1` | `informational.apis.nbc.ca` | `3032.prd.aws.bngf.local.` *(lookup by name + VPC)* | `apis.3032.prd.aws.bngf.local` | `informational.apis.nbc.ca` *(A)* or `apis.3032.prd.aws.bngf.local` *(B2)* | `CERT0011688` *(re-imported in eu-west-1)* | TBD (`enable_api=true`) | `FAILOVER` (`SECONDARY`) |

---

## 5. Terraform Layer Placement & Multi-Workspace Ownership

Because `04-api` has **no cross-region `replica` provider alias** and uses **one TFC workspace per stage/region**, resources must be cleanly split across existing workspaces with zero cross-workspace state contention:

| Layer | Module / File | Workspace Ownership | Resources Created |
|---|---|---|---|
| `02-storage` | `terraform/modules/storage/mtls_truststore.tf` | Each stage/region (`development`, `staging`, `production`, `production-dr`) | Regional S3 bucket `digitalcontent-${stage}-3032-storage-mtls-truststore-${region}` + versioned `truststore.pem` object (`etags`/version output) |
| `04-api` | `terraform/modules/api/custom_domain.tf` | Each stage/region | `aws_apigatewayv2_domain_name`, `aws_apigatewayv2_api_mapping` (`$default`), `aws_apigatewayv2_authorizer` (placeholder/hook for `REF-7554`) |
| `04-api` | `terraform/modules/api/route53.tf` | `development`, `staging`, `production`, `production-dr` | `data "aws_route53_zone"`, `aws_route53_record` (`SIMPLE` in npr; `PRIMARY` in `production`, `SECONDARY` in `production-dr`), `aws_route53_health_check` (created **only** in `production` or `production-dr` — see Section 6.4) |
| `04-api` | `terraform/modules/api/dr_failover_control.tf` | `production-dr` (`eu-west-1`) | Manual DR control-state metric/alarm + Route 53 `CLOUDWATCH_METRIC` health check (`dr_health_check_id` output) |
| `04-api` | `terraform/04-api/production/production-dr/dr_alerts_us_east_1.tf` | `production-dr` wrapper (`us_east_1` alias) | `us-east-1` Route 53 `HealthCheckStatus` monitoring alarm + SSE-KMS SNS alert topic |

**How `production` and `production-dr` share `3032.prd.aws.bngf.local` without a provider alias:**
- `04-api/production/production` (`ca-central-1`) manages the **`PRIMARY`** `aws_route53_record` (`set_identifier = "primary"`, `failover_routing_policy { type = "PRIMARY" }`) pointing to the `ca-central-1` API GW `target_domain_name` + `health_check_id`.
- `04-api/production/production-dr` (`eu-west-1`) manages the **`SECONDARY`** `aws_route53_record` (`set_identifier = "secondary"`, `failover_routing_policy { type = "SECONDARY" }`) pointing to the `eu-west-1` API GW `target_domain_name`.
- Route 53 treats `(name, type, set_identifier)` as distinct resource keys in state, so the two TFC workspaces never overwrite or conflict with each other.
- **CI/CD (`plan.yml`, `apply.yml`):** No new layers or stages are introduced, so existing `02-storage` and `04-api` pipelines run these changes automatically in `02 -> 03 -> 04` order.

---

## 6. Terraform Reference Blueprints (`Terraform 1.17.2` / `hashicorp/aws ~> 6.0`)

> **Resource Naming & Description Rule:** Use hyphens (`-`) only; never use em dashes in AWS resource names or descriptions.

### 6.1 S3 mTLS Truststore (`terraform/modules/storage/mtls_truststore.tf`)

API Gateway reads the S3 truststore object using the caller's IAM credentials at domain create/update time. Using **SSE-S3 (`AES256`)** avoids cross-service KMS key-policy issues with API Gateway; if corporate policy requires **SSE-KMS**, grant `kms:Decrypt` on the bucket KMS key to the TFC apply role. Versioning is **mandatory** so `truststore_version` can be pinned in `04-api`.

```hcl
# terraform/modules/storage/mtls_truststore.tf

variable "enable_mtls_truststore" {
  description = "Enable S3 truststore bucket for API Gateway mutual TLS"
  type        = bool
  default     = false
}

variable "truststore_pem_source_path" {
  description = "Optional local path to F5 CA truststore PEM bundle uploaded by Terraform"
  type        = string
  default     = null
}

locals {
  truststore_bucket_name = "digitalcontent-${var.stage}-3032-storage-mtls-truststore-${data.aws_region.current.region}"
}

resource "aws_s3_bucket" "mtls_truststore" {
  count  = var.enable_mtls_truststore ? 1 : 0
  bucket = local.truststore_bucket_name

  tags = merge(local.common_tags, {
    Name    = local.truststore_bucket_name
    Purpose = "API-Gateway-mTLS-Truststore"
  })
}

resource "aws_s3_bucket_ownership_controls" "mtls_truststore" {
  count  = var.enable_mtls_truststore ? 1 : 0
  bucket = aws_s3_bucket.mtls_truststore[0].id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "mtls_truststore" {
  count  = var.enable_mtls_truststore ? 1 : 0
  bucket = aws_s3_bucket.mtls_truststore[0].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "mtls_truststore" {
  count  = var.enable_mtls_truststore ? 1 : 0
  bucket = aws_s3_bucket.mtls_truststore[0].id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "mtls_truststore" {
  count  = var.enable_mtls_truststore ? 1 : 0
  bucket = aws_s3_bucket.mtls_truststore[0].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_policy" "mtls_truststore_tls_only" {
  count  = var.enable_mtls_truststore ? 1 : 0
  bucket = aws_s3_bucket.mtls_truststore[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource = [
          aws_s3_bucket.mtls_truststore[0].arn,
          "${aws_s3_bucket.mtls_truststore[0].arn}/*"
        ]
        Condition = {
          Bool = {
            "aws:SecureTransport" = "false"
          }
        }
      }
    ]
  })
}

resource "aws_s3_object" "mtls_truststore_pem" {
  count  = var.enable_mtls_truststore && var.truststore_pem_source_path != null ? 1 : 0
  bucket = aws_s3_bucket.mtls_truststore[0].id
  key    = "f5-edge-ca-truststore.pem"
  source = var.truststore_pem_source_path
  etag   = filemd5(var.truststore_pem_source_path)

  depends_on = [aws_s3_bucket_versioning.mtls_truststore]
}

output "mtls_truststore_uri" {
  description = "S3 URI of the API Gateway mTLS truststore PEM"
  value       = var.enable_mtls_truststore && var.truststore_pem_source_path != null ? "s3://${aws_s3_bucket.mtls_truststore[0].bucket}/${aws_s3_object.mtls_truststore_pem[0].key}" : null
}

output "mtls_truststore_version" {
  description = "Pinned S3 object version ID of the mTLS truststore PEM"
  value       = var.enable_mtls_truststore && var.truststore_pem_source_path != null ? aws_s3_object.mtls_truststore_pem[0].version_id : null
}
```

> **Note:** In `hashicorp/aws ~> 6.0`, `data.aws_region.current.region` replaces deprecated `.name`. Confirm consistency with existing `02-storage` files.

---

### 6.2 API Gateway Regional Custom Domain & Mapping (`terraform/modules/api/custom_domain.tf`)

```hcl
# terraform/modules/api/custom_domain.tf

variable "enable_custom_domain" {
  description = "Create Regional API Gateway v2 custom domain and mapping"
  type        = bool
  default     = false
}

variable "custom_domain_name" {
  description = "Custom domain name configured on API Gateway (Pattern A: informational*.apis.nbc.ca; Pattern B2: apis*.3032.*.aws.bngf.local)"
  type        = string
  default     = null
}

variable "server_certificate_arn" {
  description = "ACM ARN of the bank-issued imported server certificate in the target region"
  type        = string
  default     = null
}

variable "enable_mtls" {
  description = "Enable mutual TLS on API Gateway custom domain (requires ownership_verification_certificate_arn when using imported cert)"
  type        = bool
  default     = false
}

variable "ownership_verification_certificate_arn" {
  description = "ACM ARN of the public ACM-issued ownership verification certificate (mandatory for imported server cert + mTLS)"
  type        = string
  default     = null
}

variable "mtls_truststore_uri" {
  description = "S3 URI to truststore PEM bundle from 02-storage remote state"
  type        = string
  default     = null
}

variable "mtls_truststore_version" {
  description = "Pinned S3 object version ID of the truststore PEM"
  type        = string
  default     = null
}

locals {
  custom_domain_enabled = var.enable_api && var.enable_custom_domain && var.custom_domain_name != null
}

resource "aws_apigatewayv2_domain_name" "this" {
  count       = local.custom_domain_enabled ? 1 : 0
  domain_name = var.custom_domain_name

  domain_name_configuration {
    certificate_arn                        = var.server_certificate_arn
    endpoint_type                          = "REGIONAL"
    security_policy                        = "TLS_1_2"
    ownership_verification_certificate_arn = var.enable_mtls ? var.ownership_verification_certificate_arn : null
  }

  dynamic "mutual_tls_authentication" {
    for_each = var.enable_mtls ? [1] : []
    content {
      truststore_uri     = var.mtls_truststore_uri
      truststore_version = var.mtls_truststore_version
    }
  }

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-custom-domain"
  })

  lifecycle {
    precondition {
      condition     = !var.enable_mtls || (var.ownership_verification_certificate_arn != null && var.mtls_truststore_uri != null && var.mtls_truststore_version != null)
      error_message = "When enable_mtls is true with an imported server certificate, ownership_verification_certificate_arn, mtls_truststore_uri, and mtls_truststore_version must all be provided."
    }
  }
}

resource "aws_apigatewayv2_api_mapping" "default" {
  count       = local.custom_domain_enabled ? 1 : 0
  api_id      = aws_apigatewayv2_api.this[0].id
  domain_name = aws_apigatewayv2_domain_name.this[0].id
  stage       = aws_apigatewayv2_stage.default[0].id # Match existing $default stage resource name in modules/api/main.tf
}

output "custom_domain_target_domain_name" {
  description = "Regional API Gateway target domain name for Route 53 alias records"
  value       = local.custom_domain_enabled ? aws_apigatewayv2_domain_name.this[0].domain_name_configuration[0].target_domain_name : null
}

output "custom_domain_hosted_zone_id" {
  description = "Regional API Gateway hosted zone ID for Route 53 alias records"
  value       = local.custom_domain_enabled ? aws_apigatewayv2_domain_name.this[0].domain_name_configuration[0].hosted_zone_id : null
}

output "mtls_truststore_warnings" {
  description = "Any certificate warnings reported by API Gateway while parsing the S3 truststore"
  value       = local.custom_domain_enabled && var.enable_mtls ? aws_apigatewayv2_domain_name.this[0].mutual_tls_authentication[0].truststore_warnings : []
}
```

---

### 6.3 Route 53 Private Zone Lookup, Simple/Failover Alias Records & Health Check (`terraform/modules/api/route53.tf`)

> **Important AWS Rules Verified in Documentation:**
> - **Hosted Zone Lookup:** Look up the Core Network private zone by `name` + `private_zone = true` + `vpc_id` (`data "aws_route53_zone"`). Never create a new hosted zone.
> - **`evaluate_target_health = false`:** AWS documentation explicitly notes that for an API Gateway target, `EvaluateTargetHealth` provides no operational benefit and Route 53 health checks should be attached to the `PRIMARY` record instead.
> - **Private Target Health Check:** Standard Route 53 HTTP/HTTPS health checkers run from public AWS IPs and **cannot probe** private VPC/F5 origins or API Gateway endpoints blocked by WAF/allow lists. Using `type = "CLOUDWATCH_METRIC"` fits both the private-zone constraint and the manual operator control-state requirement (`REF-7584`, `REF-9231`).
> - **No TTL field on Alias records:** In Route 53, Alias records inherit the target's TTL; only non-alias records accept an explicit `ttl`.

```hcl
# terraform/modules/api/route53.tf

variable "enable_route53_record" {
  description = "Create Route 53 record in Core Network private hosted zone"
  type        = bool
  default     = false
}

variable "route53_private_zone_name" {
  description = "Core Network private hosted zone name (e.g. 3032.npr.aws.bngf.local or 3032.prd.aws.bngf.local)"
  type        = string
  default     = null
}

variable "route53_vpc_id" {
  description = "Regional VPC ID associated with the Core Network private hosted zone"
  type        = string
  default     = null
}

variable "route53_record_name" {
  description = "Origin FQDN record name (e.g. apis-dev.3032.npr.aws.bngf.local)"
  type        = string
  default     = null
}

variable "route53_routing_mode" {
  description = "Routing mode: SIMPLE (non-prod), FAILOVER_PRIMARY (prod), or FAILOVER_SECONDARY (prod-dr)"
  type        = string
  default     = "SIMPLE"

  validation {
    condition     = contains(["SIMPLE", "FAILOVER_PRIMARY", "FAILOVER_SECONDARY"], var.route53_routing_mode)
    error_message = "route53_routing_mode must be SIMPLE, FAILOVER_PRIMARY, or FAILOVER_SECONDARY."
  }
}

variable "dr_health_check_id" {
  description = "Existing Route 53 Health Check ID attached to FAILOVER_PRIMARY (either created in this stack or passed from DR control stack)"
  type        = string
  default     = null
}

locals {
  r53_enabled = local.custom_domain_enabled && var.enable_route53_record && var.route53_private_zone_name != null && var.route53_record_name != null
}

data "aws_route53_zone" "private" {
  count        = local.r53_enabled ? 1 : 0
  name         = var.route53_private_zone_name
  private_zone = true
  vpc_id       = var.route53_vpc_id
}

# Non-Prod: Simple Alias A Record
resource "aws_route53_record" "simple_alias" {
  count   = local.r53_enabled && var.route53_routing_mode == "SIMPLE" ? 1 : 0
  zone_id = data.aws_route53_zone.private[0].zone_id
  name    = var.route53_record_name
  type    = "A"

  alias {
    name                   = aws_apigatewayv2_domain_name.this[0].domain_name_configuration[0].target_domain_name
    zone_id                = aws_apigatewayv2_domain_name.this[0].domain_name_configuration[0].hosted_zone_id
    evaluate_target_health = false
  }
}

# Prod Primary (ca-central-1): Failover PRIMARY Alias A Record
resource "aws_route53_record" "failover_primary" {
  count           = local.r53_enabled && var.route53_routing_mode == "FAILOVER_PRIMARY" ? 1 : 0
  zone_id         = data.aws_route53_zone.private[0].zone_id
  name            = var.route53_record_name
  type            = "A"
  set_identifier  = "primary"
  health_check_id = var.dr_health_check_id != null ? var.dr_health_check_id : try(aws_route53_health_check.dr_control[0].id, null)

  failover_routing_policy {
    type = "PRIMARY"
  }

  alias {
    name                   = aws_apigatewayv2_domain_name.this[0].domain_name_configuration[0].target_domain_name
    zone_id                = aws_apigatewayv2_domain_name.this[0].domain_name_configuration[0].hosted_zone_id
    evaluate_target_health = false
  }

  lifecycle {
    precondition {
      condition     = var.dr_health_check_id != null || var.create_dr_health_check
      error_message = "FAILOVER_PRIMARY requires either dr_health_check_id (from remote state) or create_dr_health_check = true."
    }
  }
}

# Prod DR (eu-west-1): Failover SECONDARY Alias A Record
resource "aws_route53_record" "failover_secondary" {
  count          = local.r53_enabled && var.route53_routing_mode == "FAILOVER_SECONDARY" ? 1 : 0
  zone_id        = data.aws_route53_zone.private[0].zone_id
  name           = var.route53_record_name
  type           = "A"
  set_identifier = "secondary"

  failover_routing_policy {
    type = "SECONDARY"
  }

  alias {
    name                   = aws_apigatewayv2_domain_name.this[0].domain_name_configuration[0].target_domain_name
    zone_id                = aws_apigatewayv2_domain_name.this[0].domain_name_configuration[0].hosted_zone_id
    evaluate_target_health = false
  }
}
```

---

### 6.4 Manual DR Control-State Health Check & Static Stability (`terraform/modules/api/dr_failover_control.tf`)

#### Critical Design Warning: Do NOT Use Raw `aws cloudwatch set-alarm-state`

If a CloudWatch alarm is backed by no real metric (or an ad-hoc `set-alarm-state --state-value ALARM`), CloudWatch re-evaluates the alarm on its next period (`60s`) and **reverts it back to `OK` / `INSUFFICIENT_DATA`**, causing an **unintended automatic failback** to `ca-central-1` during an active outage!

Additionally, per AWS Route 53 Failover Best Practices (**Static Stability**):
- **Avoid Control-Plane Dependency in the Failed Region:** If the `CLOUDWATCH_METRIC` alarm lives in `ca-central-1` and `ca-central-1` suffers a regional control-plane outage, operators cannot flip the alarm or edit DNS from `ca-central-1`!
- **Recommended Sticky Control-State Mechanisms (Pick One):**
  1. **Option 1 (Recommended - Sticky Control Alarm Hosted in `eu-west-1`):** Deploy the DR control alarm in **`eu-west-1`** (`production-dr` workspace) or in a neutral region, backed by a lightweight 1-minute scheduled Lambda / EventBridge rule reading an SSM parameter (`/digitalcontent/prod/dr/primary_enabled` = `1` or `0`) and emitting custom metric `DigitalContent/DR` -> `PrimaryRouteEnabled` (`1` = healthy, `0` = failover). `InsufficientDataHealthStatus = "Healthy"` prevents accidental failover during transient metric gaps, while setting the SSM parameter to `0` keeps the alarm permanently in `ALARM` until an operator explicitly flips it back to `1` during controlled failback.
  2. **Option 2 (Simplest Zero-Compute Static Stability):** Pre-create a `CALCULATED` or `CLOUDWATCH_METRIC` health check (normally `Healthy`) and trigger failover via Route 53's global control plane in `us-east-1` (`aws route53 update-health-check --health-check-id <id> --inverted`). Zero dependency on `ca-central-1` or `eu-west-1` CloudWatch.
  3. **Option 3 (AWS Managed Data Plane):** Use **Route 53 Application Recovery Controller (ARC) Routing Controls** (cluster in 5 regions, 100% data-plane switch with zero regional control-plane dependency).

Below is the **Terraform blueprint** split cleanly to preserve single-provider purity in `terraform/modules/api`:
1. `terraform/modules/api/dr_failover_control.tf` (single regional provider) owns the Sticky Control Alarm + Route 53 Health Check and exports `dr_health_check_id`.
2. `terraform/04-api/production/production-dr/dr_alerts_us_east_1.tf` (wrapper level) defines the `us_east_1` provider alias and owns the mandatory **`us-east-1` `HealthCheckStatus` Notification Alarm** + SSE-KMS SNS topic (per AWS Route 53 security best practices).

```hcl
# terraform/modules/api/dr_failover_control.tf

variable "create_dr_health_check" {
  description = "Create the global Route 53 CLOUDWATCH_METRIC health check (enable in ONE workspace only, recommended: production-dr in eu-west-1)"
  type        = bool
  default     = false
}

variable "dr_control_alarm_region" {
  description = "AWS region hosting the sticky DR control CloudWatch alarm (eu-west-1 recommended for static stability)"
  type        = string
  default     = "eu-west-1"
}

# Sticky manual control metric alarm (evaluated every 60s; stays ALARM as long as emitted metric = 0)
resource "aws_cloudwatch_metric_alarm" "dr_primary_control" {
  count               = var.create_dr_health_check ? 1 : 0
  alarm_name          = "${var.name_prefix}-dr-primary-control"
  alarm_description   = "Manual DR failover control state for Informational API primary region (0 triggers failover to eu-west-1)"
  namespace           = "DigitalContent/DR"
  metric_name         = "PrimaryRouteEnabled"
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "ignore" # Preserves last state if heartbeat pauses briefly

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-dr-primary-control"
  })
}

resource "aws_route53_health_check" "dr_control" {
  count                           = var.create_dr_health_check ? 1 : 0
  type                            = "CLOUDWATCH_METRIC"
  cloudwatch_alarm_region         = var.dr_control_alarm_region
  cloudwatch_alarm_name           = aws_cloudwatch_metric_alarm.dr_primary_control[0].alarm_name
  insufficient_data_health_status = "Healthy" # Operator-controlled manual failover: prevent unintended failover on data gap

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-primary-health-check"
  })
}

output "dr_health_check_id" {
  description = "Route 53 Health Check ID consumed by 04-api/production/production via terraform_remote_state"
  value       = var.create_dr_health_check ? aws_route53_health_check.dr_control[0].id : null
}
```

```hcl
# terraform/04-api/production/production-dr/dr_alerts_us_east_1.tf
# Kept in the production-dr wrapper so modules/api stays single-provider without requiring a us_east_1 alias in dev/staging/production.

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

variable "dr_sns_kms_key_arn" {
  description = "KMS key ARN in us-east-1 for SSE encryption of the DR notification SNS topic"
  type        = string
}

resource "aws_sns_topic" "dr_failover_alerts" {
  provider          = aws.us_east_1
  name              = "${local.name_prefix}-dr-failover-alerts"
  kms_master_key_id = var.dr_sns_kms_key_arn

  tags = merge(module.tags.tags, {
    Name = "${local.name_prefix}-dr-failover-alerts"
  })
}

resource "aws_cloudwatch_metric_alarm" "r53_health_check_status" {
  provider            = aws.us_east_1
  alarm_name          = "${local.name_prefix}-r53-failover-triggered"
  alarm_description   = "Triggers when Route 53 health check for Informational API primary endpoint reports Unhealthy"
  namespace           = "AWS/Route53"
  metric_name         = "HealthCheckStatus"
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  alarm_actions       = [aws_sns_topic.dr_failover_alerts.arn]
  ok_actions          = [aws_sns_topic.dr_failover_alerts.arn]

  dimensions = {
    HealthCheckId = module.api.dr_health_check_id
  }

  tags = merge(module.tags.tags, {
    Name = "${local.name_prefix}-r53-failover-triggered"
  })
}
```

> **Provider Note:** Because `AWS/Route53` `HealthCheckStatus` metrics are published exclusively in `us-east-1`, placing the `us_east_1` provider alias, SNS topic, and `AWS/Route53` monitoring alarm in `04-api/production/production-dr/dr_alerts_us_east_1.tf` keeps `terraform/modules/api` strictly single-provider across all stages.

---

### 6.5 Per-Stage Wrapper Configuration (`04-api/*/main.tf`) & `enroller-manifests` Patch

**Wrapper Variable Matrix:**

| Variable | `development` | `staging` | `production` | `production-dr` |
|---|---|---|---|---|
| `enable_api` | `true` | `true` | `true` | `true` |
| `disable_execute_api_endpoint` | `false` *(Phase 1)* -> `true` *(Phase 2)* | `false` *(Phase 1)* -> `true` *(Phase 2)* | `true` | `true` |
| `enable_custom_domain` | `true` | `true` | `true` | `true` |
| `custom_domain_name` *(Pattern A)* | `informational-dev.apis.nbc.ca` | `informational-stage.apis.nbc.ca` | `informational.apis.nbc.ca` | `informational.apis.nbc.ca` |
| `enable_mtls` *(Pattern A)* | `true` | `true` | `true` | `true` |
| `enable_route53_record` | `true` | `true` | `true` | `true` |
| `route53_private_zone_name` | `3032.npr.aws.bngf.local` | `3032.npr.aws.bngf.local` | `3032.prd.aws.bngf.local` | `3032.prd.aws.bngf.local` |
| `route53_vpc_id` | `vpc-06ac24b61b59e93e6` | `vpc-06ac24b61b59e93e6` | `<prd-ca-central-1-vpc>` | `<prd-eu-west-1-vpc>` |
| `route53_record_name` | `apis-dev.3032.npr.aws.bngf.local` | `apis-stage.3032.npr.aws.bngf.local` | `apis.3032.prd.aws.bngf.local` | `apis.3032.prd.aws.bngf.local` |
| `route53_routing_mode` | `SIMPLE` | `SIMPLE` | `FAILOVER_PRIMARY` | `FAILOVER_SECONDARY` |
| `create_dr_health_check` | `false` | `false` | `false` *(pass ID via `tfe` state)* | `true` *(owns DR control in `eu-west-1`)* |

**Required `enroller-manifests` IAM Boundary Additions (`3032DisasterRecoveryBoundary` or TFC apply boundary):**

```yaml
# Add to dns permissions block in enroller-manifests/boundaries.yaml
- Sid: AllowRoute53ChangeAndHealthChecks
  Effect: Allow
  Action:
    - route53:GetChange
    - route53:CreateHealthCheck
    - route53:GetHealthCheck
    - route53:GetHealthCheckStatus
    - route53:UpdateHealthCheck
    - route53:DeleteHealthCheck
    - route53:ChangeTagsForResource
  Resource: "*"
```

---

## 7. Phased Rollout & Safe Cutover Plan

1. **Phase 0 - Governance & Gates (Pre-Code):**
   - Confirm **Pattern A vs. Pattern B2** and **F5 TLS re-encrypt** behavior (`Gate 1`).
   - Update `enroller-manifests` permissions boundary with `route53:GetChange` and `route53:*HealthCheck` (`Gate 2`).
   - Confirm `3032.prd.aws.bngf.local` VPC association in `eu-west-1` + `CERT0011688` ETA + public path `/catalog` (`Gate 3`).
2. **Phase 1 - Non-Prod Infrastructure (`development` & `staging`, zero downtime):**
   - Merge `feat/REF-7550-...` (or rebase `POST /catalog` route + `catalog_reader` Lambda).
   - Apply `02-storage` (`enable_mtls_truststore = true`, upload F5 CA PEM).
   - Import ACM server certificates (`CERT0011686`, `CERT0011687`) and create/validate ownership certs (if Pattern A).
   - Apply `04-api` with `enable_custom_domain = true`, `enable_route53_record = true`, **`disable_execute_api_endpoint = false`** so existing direct `execute-api` testing continues uninterrupted.
3. **Phase 2 - End-to-End Validation & Lock Down (`development` & `staging`):**
   - Verify `mtls_truststore_warnings` output is `[]` (empty).
   - Run Akamai -> F5 -> Route 53 -> API GW tests for both `POST /submits` and `POST /catalog` (see Section 8).
   - Flip `disable_execute_api_endpoint = true` in `development` and `staging` to close public `execute-api` bypass.
4. **Phase 3 - Production & Prod-DR Activation (`production` & `production-dr`):**
   - Prerequisite: `REF-9226` (DynamoDB Global Table `replica_enabled = true`), `REF-9231` (DR populator & `catalog-reader` deployed in `eu-west-1`), `REF-7554` (`X-BNC-Api-Key` Lambda Authorizer), `CERT0011688` imported in both regions.
   - Set `enable_api = true` in `04-api/production/production` and `04-api/production/production-dr` (applying `production-dr` first so `dr_health_check_id` exists in `tfe` remote state, or passing via variable).
   - Execute controlled manual DR failover & failback GameDay before go-live.

---

## 8. Verification Commands & Manual DR Runbook

### 8.1 Post-Apply Verification (Read-Only Checks)

```bash
# 1. Verify Custom Domain, mTLS truststore warnings, and API Mapping in ca-central-1
aws apigatewayv2 get-domain-names --region ca-central-1
aws apigatewayv2 get-api-mappings --domain-name <custom_domain_name> --region ca-central-1

# 2. Verify Private Route 53 Record Sets
aws route53 list-resource-record-sets \
  --hosted-zone-id Z0182257306C4OU2PEACS \
  --query "ResourceRecordSets[?starts_with(Name, 'apis')]"

# 3. Verify from inside VPC / F5 path that private DNS resolves to Regional API GW IPs
dig +short apis-dev.3032.npr.aws.bngf.local

# 4. Verify Public Edge (Akamai -> F5 -> Route 53 -> API GW) from allowlisted network / AEMaaCS
curl -i -X POST "https://informational-dev.apis.nbc.ca/catalog" \
  -H "Content-Type: application/json" \
  -H "X-BNC-Api-Key: <vault-key>" \
  -d '{"productCode":"..."}'
```

### 8.2 Manual DR Failover & Controlled Failback Runbook

| Step | Action | Expected Behavior |
|---|---|---|
| **Failover 1** | Operator verifies `eu-west-1` DynamoDB Global Table & reader Lambda are healthy, activates `eu-west-1` catalog populator (`REF-9231`), and sets DR control state to failover (SSM parameter `PrimaryRouteEnabled = 0` or `aws route53 update-health-check --inverted`). | Sticky control alarm enters `ALARM` (or health check inverts). |
| **Failover 2** | Route 53 Health Check transitions to `Unhealthy` (within `60s`), `us-east-1` `r53-failover-triggered` alarm notifies encrypted SNS topic. | Route 53 answers `apis.3032.prd.aws.bngf.local` with **`SECONDARY` (`eu-west-1`)** Regional API Gateway target. |
| **Failover 3** | Verify F5 DNS cache / Resolver respects record shift and `POST /catalog` + `POST /submits` succeed from `eu-west-1`. | Zero Akamai or F5 config edits needed; traffic stays on `eu-west-1` indefinitely until operator acts. |
| **Failback 1** | Once `ca-central-1` is confirmed healthy and Global Table replication is caught up, operator restores `PrimaryRouteEnabled = 1` (or removes `--inverted`). | Health check returns to `Healthy`; SNS sends recovery notification; traffic gradually returns to `PRIMARY` (`ca-central-1`). |
| **Failback 2** | Deactivate `eu-west-1` standby populator Lambda to restore single-writer active-passive state. | System returns to steady-state `ca-central-1` primary. |

---

## 9. Security, Observability & Documentation Hygiene

- **Security Controls:**
  - **S3 Truststore:** `BlockPublicAcls` / `BlockPublicPolicy` / `IgnorePublicAcls` / `RestrictPublicBuckets` = `true`, `BucketOwnerEnforced`, `aws:SecureTransport = false` Deny policy, versioning enabled, pinned `truststore_version`.
  - **Default Endpoint Lockdown:** Set `disable_execute_api_endpoint = true` across all stages once custom domain validation passes so Akamai/F5/mTLS cannot be bypassed.
  - **Control-Plane Auditing:** Ensure CloudTrail logs Route 53 (`ChangeResourceRecordSets`, `UpdateHealthCheck`), ACM, and API Gateway domain changes.
  - **DNS Query Logging (Conditional - Q12):** If corporate security mandates Route 53 Resolver Query Logging for `vpc-06ac24b61b59e93e6` / `vpc-073c8bc021af9011f`, deliver logs to a KMS-encrypted CloudWatch Log Group or SSE-KMS S3 bucket with restricted IAM read access.
  - **SNS Encryption:** DR failover SNS topic encrypted via KMS (`kms_master_key_id`) with subscriptions restricted to authorized ops personnel.
- **Observability Alarms to Add in `04-api`:**
  - API Gateway `4xx` spike, `5xx` spike (already present), throttle/count alarms, Lambda authorizer denial spikes (`REF-7584`), and `us-east-1` Route 53 `HealthCheckStatus < 1`.
- **Repo Documentation Fixes Needed:**
  - Correct `README.md:20` and `.github/skills/onboarding/REFERENCE.md:80` once custom domain, ACM, and Route 53 are implemented.
  - Reconcile Confluence `RDSW 2831920062` (`informational-origin.apis.nbc.ca`, `/informational/catalog`) with `TGV-11276` (`informational*.apis.nbc.ca/catalog`, `*.3032.*.aws.bngf.local`).

---

## 10. Jira Ticket Alignment Matrix

| Jira Ticket | Owner / Status (per Handoff) | Spec Coverage |
|---|---|---|
| **`TGV-11276`** | Network (Done 2026-11-24) | Authoritative hostnames (`informational*.apis.nbc.ca` & `apis*.3032.*.aws.bngf.local`); verify non-prod `REQ0295038` closure (`Gate 3`). |
| **`IOC-13454`** | Akamai | Public edge routing & Staging/Prod activation check (`Gate 3`, Section 8.1). |
| **`IOC-13455`** | F5 / Firewall | Resolve passthrough vs. re-encrypt & SNI forwarding (`Gate 1`). |
| **`REF-7583`** | Certs / Private Zone (Waiting for Build) | Private zone lookup records (`Section 6.3`), ACM server + ownership cert imports (`Section 6.2`), F5 client cert truststore (`Section 6.1`). |
| **`REF-7584`** | API GW Custom Domain, mTLS, Alarms | `aws_apigatewayv2_domain_name`, `api_mapping`, `disable_execute_api_endpoint = true`, `4xx`/throttle alarms (`Section 6.2`, `Section 9`). |
| **`REF-7554`** / **`REF-9225`** | Catalog Auth | `X-BNC-Api-Key` Lambda Authorizer + decision on API Key + mTLS vs. API Key only (`Gate 1`, `Section 6.2`). |
| **`REF-7586`** | Akamai `/catalog` Path & WAF | Akamai path/allow list/WAF rules for `/catalog` (`Section 3`). |
| **`REF-8345`** | Public Certs | `CERT0011686/7/8` SANs & tracking `CERT0011688` completion (`Section 4`, `Gate 3`). |
| **`REF-9231`** / **`REF-9226`** | DR Failover & Global Table | Failover alias pair + sticky manual DR health check (`Sections 6.3, 6.4, 8.2`), aligned with DynamoDB Global Table & DR populator activation. |
