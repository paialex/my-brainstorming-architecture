# Handoff: Route 53, Custom Domain, and DR Ingress for `/catalog`

- **Collected:** 2026-12-04, read-only.
- **Repo:** `NBC-DigitalRetail/digitalcontent-aws-infrastructure`, `origin/main` @ `bf59f85` *(note: earlier draft references to `NBC-Digital-Portal` were incorrect)*.
- **Sources:**
  - `NBC-DigitalRetail/digitalcontent-aws-infrastructure` (`origin/main` @ `bf59f85`) + unmerged branch `origin/feat/REF-7550-scheduled-catalog-populate-mapping-including-9143`
  - `enroller-manifests` @ `82b9c66f6a`
  - AWS CLI on npr account `205785239932` as role `3032-ReleaseManager` (`ca-central-1` and `eu-west-1`)
  - Jira (`REF` and `TGV`)
  - Confluence (`WAEM` and `RDSW`)
- **Not covered:** prd account `624221753672` is out of reach, so `production` and `production-dr` facts come from Terraform or docs only.

> **Legend:** `✓` confirmed · `~` planned or documented only · `✗` absent · **Unconfirmed / Ask network team**

---

## TL;DR

1. **Domain:** `informational.apis.nbc.ca` (plural **apis**).
   - Public names: `informational-dev.apis.nbc.ca`, `informational-stage.apis.nbc.ca`, `informational.apis.nbc.ca`.
   - Origin names F5 resolves: `apis-dev.3032.npr.aws.bngf.local`, `apis-stage.3032.npr.aws.bngf.local`, `apis.3032.prd.aws.bngf.local`.
   - Sources: `TGV-11276` (network team, Done) and Confluence *AEM - Certificats* page.
   - No `qa` environment exists.
2. **Shared API:** `/catalog` shares the **same HTTP API** and the planned **single custom domain** with `/submits`. Already live in `dev` through the unmerged branch: route `POST /catalog` on API `h6t2jsfnhe`.
3. **Nothing built yet:** No Route 53 records, ACM certificate, API Gateway custom domain, API mapping, mTLS truststore, authorizer, or WAF association exists in IaC or in `npr`.
4. **DR is design only:** A Route 53 failover alias pair (`PRIMARY ca-central-1`, `SECONDARY eu-west-1`) behind a stable origin name, failed over **manually** through an operator-set health-check control state (`REF-7584`, `REF-9231`, Informational API Solution Design).
   - Production APIs have `enable_api = false`.
   - There is no `/health` route.

---

## 1. Repository and IaC Structure

| Item | Value | Source |
|---|---|---|
| Repo | `NBC-DigitalRetail/digitalcontent-aws-infrastructure`; no separate Product Catalog repo or stack | git remote |
| Layers | `terraform/{02-storage,03-compute,04-api,99-util}/{non_production/{development,staging},production/{production,production-dr}}`. There is no `01-foundation`. Apply order is `02 -> 03 -> 04`. | tree, `AGENTS.md` |
| Modules | `terraform/modules/{api,compute,storage,tags}`; wrappers use `source = "../../../modules/"` | `04-api/*/main.tf` |
| Terraform | `1.17.2` (`required_version`, `.terraform-version`, `mise.toml`) | `04-api/*/provider.tf` |
| Providers | `hashicorp/aws ~> 6.0` everywhere; `03-compute` also uses `archive ~> 2.0` and `vault ~> 5.0` | `*/provider.tf` |
| Regions | `development`, `staging`, and `production`: `ca-central-1`. `production-dr`: `eu-west-1`. | `04-api/production/production-dr/provider.tf:12` |
| Multi-region aliases | **Only `02-storage`** has `provider "aws" { alias = "replica" }`: `eu-west-1` for `development`, `staging`, `production`, and `ca-central-1` for `production-dr`. **`04-api` has no alias**, so each region is a separate stack and workspace. | `02-storage/*/provider.tf:16-20` |
| Backend | TFC `cloud {}` block: org `bnc-prod`, project `digitalcontent-infra`, workspace `digitalcontent-infra---` | `04-api/non_production/development/backend.tf:1-9` |
| Cross-layer data | `terraform_remote_state` (`tfe`) in wrappers only; modules stay pure. `04-api` reads `03-compute` outputs. | `04-api/*/main.tf:1-9`, `AGENTS.md` |
| Naming | `digitalcontent-${stage}-${component_short}`, e.g. `digitalcontent-development-api` | `04-api/*/locals.tf` |
| Tags | `module "tags"` (`modules/tags`) feeds both `default_tags` and module `tags` argument. LZ2 tags: `bnc_applicationid=3032`, `bnc_exposure=private`, `bnc_account_substage=com`. Account chosen by ternary: prd `624221753672`, npr `205785239932`. | `modules/tags/main.tf` |
| Corporate modules | `artifacts.bnc.ca/nbc-terraform__nbc-iac/...`: `terraform-aws-lambda` `11.0.0` and `terraform-aws-dynamodb-table` `13.0.0`. **No corporate Route 53, ACM, or API Gateway module in use.** | `modules/compute/*.tf`, `modules/storage/main.tf` |
| Platform guardrails | `enroller` lists services `api_gateway`, `certificate_manager`, and `dns` with VPC `shared-1`. Security groups and permissions boundaries are managed in `enroller-manifests`. | `enroller-manifests/enroller/3032.yaml:96-115` |
| CI | `plan.yml` and `apply.yml`. A new component or stage must be added to both. | `AGENTS.md` |

> **Doc drift note:** `README.md:20` and `.github/skills/onboarding/REFERENCE.md:80` say `04-api` contains "custom domain, ACM, Route53". **This is not true**: none of it is implemented. `doc/designs/REF-9143-forms-backend-foundation.md:42,135,137` notes that "Route53 isn't ready".

---

## 2. Route 53 and DNS Today

- **Terraform:** A search of `terraform/**` on `main` and on the branch finds no `aws_route53_*`, `aws_acm_*`, `aws_apigatewayv2_domain_name`, `aws_apigatewayv2_api_mapping`, `aws_route53_health_check`, or `aws_route53_resolver_query_log_config` resources and no `data "aws_route53_zone"`. `✗`
- **npr account** (`aws route53 list-hosted-zones`, `list-resource-record-sets`, `list-health-checks`):

| Zone | Type | Id | Owner | Contents |
|---|---|---|---|---|
| `3032.npr.aws.bngf.local.` | **Private** | `Z0182257306C4OU2PEACS` | Core Network (`REF-7583`: "existing Core Network zones ... records created by our dev team") | 118 records: 116 `A`, plus `NS` and `SOA`. AEM `*.sites`/`dam` only. **No `apis-dev` or `apis-stage` record.** |
| `3032.prd.aws.bngf.local.` | Private (per `REF-7583`) | - | Core Network | **Unconfirmed** (no prd access) |
| `informational-origin.apis.nbc.ca` (delegated) | - | - | - | **Does not exist.** Appears only in the Informational API Solution Design and conflicts with `TGV-11276`; see Q1. |

- **Existing failover pattern (AEM sites, not managed by this repo; a useful template):**
  - `*.pp.sites` / `*.dr.sites`: the `PRIMARY` record `live_sites` is an alias to the internal ALB, evaluated by a `CLOUDWATCH_METRIC` health check; the `SECONDARY` record `unavailability_sites` is an alias to the unavailability ALB.
  - Health checks:
    - `f12ddedf...` uses alarm `website-response-time-check-sites-pp2` in `ca-central-1`;
    - `1499de23...` uses alarm `website-response-time-check-sites-dr2` in `eu-west-1`;
    - `InsufficientDataHealthStatus = Healthy`.
- **Resolver:** `route53resolver list-resolver-query-log-configs` returns **none** in either region. Only rule is the autodefined Internet Resolver. VPCs: `ca-central-1` `vpc-06ac24b61b59e93e6`, `eu-west-1` `vpc-073c8bc021af9011f`.
- **Permissions:** `3032DisasterRecoveryBoundary` (`boundaries.yaml:632`, `dns` block at `:751-773`) allows on `hostedzone/*`:
  - `route53:ListHostedZones*`, `ListHealthChecks`, `ListResourceRecordSets`, `ChangeResourceRecordSets`;
  - `ec2:DescribeVpcs`, `elasticloadbalancing:DescribeLoadBalancers`.
  - It does **not** allow `route53:CreateHealthCheck`, `GetHealthCheck`, `UpdateHealthCheck`, `DeleteHealthCheck`, or `CreateHostedZone`. **Ask the platform team** which TFC role or boundary applies to Route 53 changes.

| Item for `/catalog` | Deployed today |
|---|---|
| Private zones `npr`/`prd` | `✓` `npr` (Core Network) · `~` `prd` |
| `apis-dev` / `apis-stage` record in the `npr` zone | `✗` |
| `apis` record in the `prd` zone (simple or failover) | `✗` / **Unconfirmed** |
| Route 53 health checks for the API | `✗` |
| Resolver query logging | `✗` |
| Public DNS `informational*.apis.nbc.ca` -> Akamai | `✓` per network team: PROD `REQ0290591` complete; NON-PROD `REQ0295038` in progress as of 2026-10-08 (`TGV-11276`). **Confirm** non-prod completion. |

---

## 3. Ingress Topology: Akamai -> F5 -> Route 53 -> API Gateway

```text
AEMaaCS (server-side) / browser
  -> Akamai (property apis.nbc.ca; WAF, path rules; IP allow list on /catalog) [IOC-13454]
  -> F5 BIG-IP (BNC edge; firewall; presents NBC client cert = mTLS) [IOC-13455]
     └─ resolves origin FQDN via Route 53 private zone (DNS only, not inline)
  -> API Gateway custom domain (REGIONAL, mTLS truststore = F5 issuer) [REF-7584, not built]
  -> HTTP API $default stage -> POST /submits | POST /catalog -> Lambda

DR: origin record failover PRIMARY ca-central-1 -> SECONDARY eu-west-1 [REF-9231, not built]
```

**Hostnames.** Primary source is `TGV-11276` (comment by M. Lepage on 2026-10-02); network team (R. Beaudoin) closed the ticket on 2026-11-24 with "components in place in Telecom infra". Certificate rows come from Confluence *AEM - Certificats* (page `60901321`).

| Env | Public (Akamai) | Origin FQDN (F5 -> Route 53 -> API GW custom domain) | Public certificate (`REF-8345`) | Account / region |
|---|---|---|---|---|
| `dev` (`development`) | `informational-dev.apis.nbc.ca` | `apis-dev.3032.npr.aws.bngf.local` | `CERT0011686` / `TASK0231677`: CN `apis-dev.3032.npr.aws.bngf.local`, SAN `informational-dev.apis.nbc.ca`, valid to 2028-11-03 | `205785239932` / `ca-central-1` |
| `qa` | **None.** Repo has no `qa` stage. | - | - | - |
| `stage` (`staging`) | `informational-stage.apis.nbc.ca` | `apis-stage.3032.npr.aws.bngf.local` | `CERT0011687` / `TASK0231678`: CN `apis-stage...`, SAN `informational-stage...`, valid to 2028-11-03 | `205785239932` / `ca-central-1` |
| `prod` (`production`) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` | `CERT0011688`: CN `apis.3032.prd.aws.bngf.local`, SAN `informational.apis.nbc.ca`, status **wip** | `624221753672` / `ca-central-1` |
| `prod-dr` (`production-dr`) | Same as prod (`informational.apis.nbc.ca`) | Same origin name, failover record (design) | Same certificate re-imported in `eu-west-1` (**Unconfirmed**) | `624221753672` / `eu-west-1` |

- **Spelling:** `informational.apis.nbc.ca`, plural (`TGV-11276`, `REF-8345`, `REF-7554`, Confluence `WAEM 2566078228`). `informational.api.nbc.ca` does not appear anywhere.
- **Conflicting design doc:** Confluence *AEMasCS-NBC Informational API - Solution Design* (`RDSW 2831920062`) gives different names:
  - public `apis.nbc.ca/informational/*`
  - origin `informational-origin.apis.nbc.ca`, a delegated zone in our Route 53
  - dev `development.informational-origin.apis.nbc.ca`, reached directly without Akamai or F5
  - that page and *Product Catalog Integration* (`2831928963`) also use path `/informational/catalog`
  - **Treat `TGV-11276` values as authoritative; see Q1 and Q2.**
- **F5:** F5 is in the path (`TGV-11276`; `IOC-13455` covers F5 and firewall). Per design doc, F5 is the last hop and presents the mTLS client certificate. M. Lepage asked for "F5 passthrough de preference"; whether F5 runs in passthrough or re-encrypts is **Unconfirmed** (passthrough is incompatible with F5 presenting a client cert; see Q3).
- **Akamai:** `IOC-13454` (Akamai) and `REF-7586` (paths + WAF for `/submits` and `/catalog`, still Open). Akamai staging vs. production activation is **Unconfirmed**.
- **Allow list:** Non-prod Adobe IP allow list is in `TGV-11276`, comment of 2026-10-07 (10 CIDRs). AEMaaCS dedicated egress `52.139.4.65` comes from `REF-9197` (untested).
- **Allowed methods:** `GET` and `POST` (`TGV-11276`).
- **Does `/catalog` share `/submits`?** Yes: one HTTP API per stage (`POST /submits`, `POST /catalog`), one custom domain per env/region, one origin record (`modules/api/main.tf:36-73`, dev API `h6t2jsfnhe`, `REF-7554`, `REF-7584`, Solution Design).

**API Gateway per stage:**

| Stage | Type | Endpoint | `enable_api` | `disable_execute_api_endpoint` | Live (`npr`) |
|---|---|---|---|---|---|
| `development` | HTTP API (v2) | `REGIONAL`, default `execute-api` only | `true` | **`false`** | `h6t2jsfnhe`: `POST /submits` & `POST /catalog`; `$default` stage, burst 100 / rate 50; no client cert; no custom domain |
| `staging` | HTTP API (v2) | `REGIONAL`, default only | `true` | **`false`** | `3ihsw0xarb`: `POST /submits` only; CORS headers drift from `main` (`content-type` only) |
| `production` | HTTP API (v2) | - | **`false`** | `true` | not created (Terraform-derived) |
| `production-dr` | HTTP API (v2) | - | **`false`** | `true` | not created (Terraform-derived) |

- Sources: `04-api/*/main.tf:22,32,34`; `apigatewayv2 get-apis`, `get-stages`, `get-routes`; `get-domain-names` returns **empty** in both regions. REST (v1) APIs and domains: none.
- Planned: `REGIONAL` custom domain, `disable_execute_api_endpoint = true` in all four stages, mTLS (`REF-7584`). `PRIVATE` (VPC endpoint) and `EDGE` endpoints are not in scope.

---

## 4. TLS, Certificates, and mTLS

- **ACM today:** None for `api` or `informational`. `acm list-certificates` shows 34 `IMPORTED` AEM certificates in `ca-central-1` and 19 in `eu-west-1` (`*.sites.3032.npr.aws.bngf.local`, `dam-pp.bnc.ca`, `www-pp.bnc.ca`). `✗` for `/catalog`.
- **Planned (`REF-7583`, Waiting for Build):**
  - Per env/region: internal server cert + **ACM ownership-verification certificate**, imported because certificates are bank-issued (not ACM-public with DNS validation).
  - Public certs in `REF-8345` terminate on Akamai, F5, or both (**Unconfirmed** which hop).
  - Renewal owned by bank certificate team; `CRYPTO-12466` revoked old `CERT0011679`, `80`, `81`.
- **Ownership-verification certificate:** An API Gateway custom domain with mTLS **requires an ownership-verification certificate** when the server cert is imported or private. Consistent with `REF-7583`.
- **mTLS today:** None. No truststore bucket/object in `npr`: `s3 ls` of `nbc.ca-central-1.3032.npr.com` and `nbc.eu-west-1.3032.npr.com` found no PEM; `3032-npr-com` holds patch logs only. `dev` stage has no client cert.
- **mTLS planned:**
  - Truststore is an S3 PEM, **pinned object version**, trusting **only the F5 edge issuer**; NBC client cert from F5 (`REF-7583`, `REF-7584`, Solution Design).
  - `dev` uses a separate dev client issuer and is reached directly per Solution Design.
  - Bucket name/key is **Unconfirmed**.
- **Caller authentication for `/catalog`:** Lambda `REQUEST` authorizer on `X-BNC-Api-Key` (Vault map) + Akamai IP allow list scoped to `/catalog` (`REF-7554`). `REF-9225` is still deciding between API key alone vs. API key + mTLS.
- **WAF:** Enforced at Akamai (`REF-7586`, `REF-9232`). No AWS WAFv2 association in Terraform. `wafv2 list-web-acls` returns `AccessDenied` for `3032-ReleaseManager`.
- **Alarms:** Terraform defines only `digitalcontent--api-5xx` (`modules/api/main.tf:80-98`) and catalog populator alarms (`DigitalContent/ProductCatalogPopulator`). `REF-7584` and Solution Design add 4xx/5xx spikes, throttles, authorizer denials. Route 53 health-check alarms are not built.
- **IAM:** `users_permissions.yaml:165-208` grants `ApiGatewayManage` (including `/domainnames` and `/domainnames/*/apimappings`). `3032LambdaExecutionBoundary` (`boundaries.yaml:253`) has no `route53`, `acm`, or `apigateway` actions (none needed by Lambdas).

---

## 5. DR and Health Checks

- **Planned design (`REF-7584`, `REF-9231` Open, Solution Design):**
  - Both prod regions run a matching custom domain, certificate, truststore, API, reader, and cache.
  - Route 53 **failover** alias: `PRIMARY` is `ca-central-1` custom domain, `SECONDARY` is `eu-west-1`.
  - Stable origin name so Akamai and F5 need no change.
  - Failover is **manual**: "an operator sets an approved control state; a Route 53 health check fails the PRIMARY alias." Automatic failover is future work.
  - `dev` and `staging` get **simple** records.
- **Not Akamai GTM:** Design names neither Akamai GTM nor Akamai origin failover. Confirm F5/GTM monitoring (Q5).
- **Reuse candidate:** Existing AEM pattern (`CLOUDWATCH_METRIC` health check on an alarm) fits the "control state" model.
- **Data layer:**
  - Catalog cache has `replica_enabled = false` (`modules/storage/main.tf:158-182`); `REF-9226` plans a Global Table (`REQ-DR-02`).
  - Populator has no `eu-west-1` activation (`REF-9231`, `REQ-DR-01`, `REQ-DR-03`, `REQ-NET-02`).
  - `eu-west-1` `npr` has no `digitalcontent` Lambdas, tables, or alarms.
- **Health endpoint:** `✗`. No `GET /health` route exists in Terraform or live; routes are `POST /submits` and `POST /catalog`. Check whether IP allow list and API key block health probes.

---

## 6. Product Catalog Resources

| Resource | Name | Where | State |
|---|---|---|---|
| DynamoDB cache | `digitalcontent--storage-product-catalog-cache`: PK `productDomain`, SK `productCode`, `PAY_PER_REQUEST`, TTL `ttl`, no stream, no replica | `modules/storage/main.tf:158-182` | `✓` dev and staging (`ca-central-1`) |
| Populator Lambda (EBX/8275 client) | `digitalcontent--compute-product-catalog-populator`: `py3.14`, 600s, 512 MB, reserved concurrency 1, VPC, Vault extension; dev `CATALOG_API_ENDPOINT=https://product-management-ti.apis.bnc.ca` | `modules/compute/product_catalog_populator.tf:28-61`, `role.tf:325-395`, `03-compute/non_production/development/locals.tf:45` | `✓` dev and staging |
| Populator alarms | `digitalcontent-development-compute-catalog-{cards,transac-banking}-{failed,missed}` | branch, `03-compute` | `✓` dev |
| Config bucket | `digitalcontent-development-storage-product-catalog-config` | live S3 | `✓` dev (branch) |
| Catalog reader (handler) Lambda | `digitalcontent-development-compute-product-catalog-reader`: `py3.14`, 5s, VPC; env `ALLOWED_SOURCE_CIDRS=["52.139.4.65/32"]` | branch `modules/compute/catalog_reader.tf`, `03-compute/non_production/development/main.tf:263` | `~` dev only (`POC REF-9197`); not on `main` |
| API route | `POST /catalog` -> reader (integration `by82v4e`, `AWS_PROXY` 2.0); no authorizer | branch `modules/api/main.tf:36-73` | `~` dev only |
| Authorizer Lambda (`X-BNC-Api-Key`) | - | - | `✗` (`REF-7554`) |
| "EBX client" Lambda | Not a separate Lambda. Populator is the 8275 Product Directory client via Okta `product:read`. | `doc/designs/REF-8299-product-catalog-populator.md` | **Ask** if a separate EBX client is expected |

---

## 7. Relevant Snippets

```hcl
# terraform/modules/api/main.tf (main)
resource "aws_apigatewayv2_api" "this" {
  count                        = var.enable_api ? 1 : 0
  name                         = var.name_prefix
  protocol_type                = "HTTP"
  disable_execute_api_endpoint = var.disable_execute_api_endpoint
  cors_configuration {
    allow_origins = ["*"]
    allow_methods = ["POST", "OPTIONS"]
    allow_headers = ["Content-Type", "Origin", "Referer", "X-Page-Url"]
  }
}

resource "aws_apigatewayv2_route" "post_items" {
  route_key = "POST /submits"
  target    = "integrations/${aws_apigatewayv2_integration.lambda[0].id}"
}
# + $default stage (auto_deploy, throttling, JSON access logs), lambda permission, 5xx alarm
```

```hcl
# branch feat/REF-7550-... : terraform/modules/api/main.tf:36-73
locals {
  catalog_route_enabled = var.enable_api && var.catalog_lambda_invoke_arn != null
}

resource "aws_apigatewayv2_route" "post_catalog" {
  count     = local.catalog_route_enabled ? 1 : 0
  api_id    = aws_apigatewayv2_api.this[0].id
  route_key = "POST /catalog"
  target    = "integrations/${aws_apigatewayv2_integration.catalog[0].id}"
}

resource "aws_lambda_permission" "apigw_catalog" {
  source_arn = "${aws_apigatewayv2_api.this[0].execution_arn}/*/POST/catalog"
}
```

---

## Missing for `/catalog` (Gap List)

1. Origin FQDN records in Core Network private zones, created by our team per `REF-7583` (`data "aws_route53_zone"` lookup).
2. ACM imports per environment and region: server cert + ownership-verification cert (`REF-7583`).
3. `aws_apigatewayv2_domain_name` (`REGIONAL`, `TLS_1_2`, `mutual_tls_authentication` with S3 truststore URI + pinned version) and `aws_apigatewayv2_api_mapping` to `$default`.
4. S3 truststore bucket and object holding the F5 issuer PEM.
5. `disable_execute_api_endpoint = true` in `dev` and `staging` once custom domain works.
6. Prod and Prod-DR: `enable_api = true`; failover record pair + Route 53 health check with control-state alarm; `eu-west-1` reader; DynamoDB Global Table (`REF-9226`); DR populator activation; runbook.
7. `X-BNC-Api-Key` Lambda authorizer (`REF-7554`).
8. Akamai `/catalog` path, WAF, and allow list (`REF-7586`).
9. Alarms: 4xx, throttles, authorizer denials, health check.
10. Optionally, Resolver query logging if security requires it.
11. Platform changes: Route 53 health-check IAM permissions in `enroller-manifests`, if the TFC role is bound by `3032DisasterRecoveryBoundary`.
12. `README.md` and onboarding corrections.

---

## Open Questions (Ask Network, Platform, and Architecture)

1. **Origin hostname conflict:** `TGV-11276` gives `apis(-dev|-stage).3032.{npr,prd}.aws.bngf.local` vs. Solution Design (`RDSW 2831920062`) `informational-origin.apis.nbc.ca`. Which is authoritative?
2. **Public host and path:** `informational(-dev|-stage).apis.nbc.ca/catalog` or `apis.nbc.ca/informational/catalog`? Does Akamai rewrite `/informational/*` to `/*`?
3. **F5 mode:** Passthrough or re-encrypt? If F5 presents the NBC client cert, it must terminate TLS. Which hop terminates `REF-8345` public certs, and which SNI does F5 send?
4. **Client cert issuer:** Which issuer/CA chain goes into the API GW truststore for F5? Separate dev issuer? Truststore bucket location?
5. **Health detection:** Do F5 or Akamai health-check origin, or does Route 53 failover alone drive DR? Is manual control state a CloudWatch alarm or SSM parameter? Who owns the runbook?
6. **prd zone:** Is `3032.prd.aws.bngf.local` associated with the `eu-west-1` prd VPC? Does F5 resolve via a Resolver inbound endpoint?
7. **Route 53 permissions:** Which role and permissions boundary does TFC apply use? `3032DisasterRecoveryBoundary` lacks `route53:*HealthCheck`.
8. **Non-prod DNS:** Is `REQ0295038` / `RITM0520710` complete? Is `IOC-13454` activated on Akamai staging or production?
9. **Prod certificate:** `CERT0011688` shows `wip`. ETA and `eu-west-1` import plan?
10. **AEMaaCS egress:** Is `52.139.4.65` confirmed for dev, stage, prod (`REF-9197`)? Is the 10-CIDR Adobe list still required?
11. **WAF:** Is AWS WAF required on API Gateway in addition to Akamai?
12. **Query logging:** Does security mandate Resolver query logging?
13. **Health route:** Should `GET /health` be added outside auth/IP allow list for probes?
14. **EBX client:** Is a separate "EBX Client Lambda" expected, or is the populator (`8275` client) the intended component?
