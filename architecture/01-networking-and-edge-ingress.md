# Part 1: Networking, Edge, Split-Horizon DNS & Zero-Trust mTLS Ingress (`04-api` & VPC)

> **Master Blueprint:** [ARCHITECTURE.md](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/ARCHITECTURE.md) | **Interactive Diagram:** [01-networking-and-edge-ingress.html](file:///Users/alexandrupascan/Developer/playground/my-brainstorming-architecture/architecture/01-networking-and-edge-ingress.html)  
> **Repositories:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure` (`04-api`) & `NBC-Community/enroller-manifests` (`enroller/3032.yaml`, `3032-nbc.yaml`)  
> **AppID:** `3032` (`nbc.ca` / `bngf.local`)  
> **Regions:** `ca-central-1` (Primary — `development`, `staging`, `production`) & `eu-west-1` (Standby DR — `production-dr`)

---

## 1. Executive Summary & Locked Architectural Decisions

Part 1 defines the complete **Inbound & Outbound Network Perimeter** for Application `3032`: from the visitor's browser submitting an AEM form, through **Akamai Edge (WAF)** and **Corporate F5 BIG-IP (L4 SSL Pass-Through)**, into **Amazon API Gateway HTTP API v2 (`04-api`)**, and out from **Private VPC Subnets (`shared-1`)** through **Checkpoint / CloudGuard Egress Inspection (`bnc-root-ca-g2.pem`)**.

| Architectural Decision | Locked Specification | Rationale & FinOps / Security Impact |
| :--- | :--- | :--- |
| **Gateway Engine (`04-api`)** | **Amazon API Gateway HTTP API v2** (`aws_apigatewayv2_*` raw resources; `protocol_type = "HTTP"`, `payload_format_version = "2.0"`). | **`-70%` Lower Cost** (`$1.00/M` requests vs `$3.50/M` on REST API v1) and ~60% lower gateway latency (`< 10ms`). *(Note: LZ2 `terraform-aws-api-gateway` v3.0.0 supports legacy REST v1 only and is not used).* |
| **2-Hop TLS with F5 L4 Pass-Through & Zero-Trust mTLS** | **Hop 1:** Browser $\rightarrow$ Akamai Edge (Public TLS).<br/>**Hop 2:** Akamai $\rightarrow$ F5 BIG-IP (L4 Pass-Through) $\rightarrow$ API Gateway Regional Custom Domain with **Mutual TLS (`mutual_tls_authentication`)** and **`disable_execute_api_endpoint = true`**. | Prevents any direct internet bypass of Akamai WAF. API Gateway Cryptographically verifies Akamai's client certificate against the NBC Internal PKI CA bundle in S3 (`truststore.pem` with pinned version). |
| **Internal PKI Certificate Lifecycle (ACM)** | Server certificate (`CN = apis*.3032.*.aws.bngf.local`, `SAN = informational*.apis.nbc.ca`) issued by NBC Internal PKI (`BNC_NBC_ROOT_CA_G2` $\rightarrow$ `BNC_NBC_SSL_CA_G2` $\rightarrow$ `BNC_NBC_TLS_CA1_RSA_G2`) and imported into **AWS ACM** (or automated via LZ2 `terraform-aws-acm-certificate-automation` `v4.3.1`). | Monitored via EventBridge rule (`ACM Certificate Approaching Expiration`) routed to Datadog 45/30/14 days before expiry. |
| **Native Gateway CORS & Explicit Routes** | Single-array `cors_configuration` handled natively at API Gateway (`POST /submits`, `GET /health`). No `$default` catch-all route. | Browser `OPTIONS` preflight requests and invalid URL scans are answered/rejected by API Gateway at **`$0.00` Lambda cost**. |
| **Profile B Stage Throttling (`20 RPS` / `30` Burst)** | `default_route_settings`: `throttling_rate_limit = 20`, `throttling_burst_limit = 30`, paired 1:1 with `reserved_concurrent_executions = 30` on `submits-handler`. | Protects downstream compute and storage from traffic floods (`429 Too Many Requests`) while guaranteeing dedicated concurrency. |
| **100% Private VPC Execution & Merged CA Bundle (`combined-ca-bundle.pem`)** | All Lambdas run in `shared-1` Private Subnets parameterized by `var.regional_network_config[local.region]` with egress-only Security Group `digitalcontent-3032-sgr-{npr,prd}-lambda` (`3032-nbc.yaml`) and package **`combined-ca-bundle.pem` (`certifi` + `bnc-root-ca-g2.pem`)**. | Ensures seamless TLS verification for **both** AWS VPC Endpoints (signed by Amazon Trust Services) and external HTTPS calls via `direct2Internet` (re-signed by Checkpoint/CloudGuard using `bnc-root-ca-g2`). |

---

## 2. Inbound Topology: Split-Horizon DNS & 2-Hop mTLS Sequence

### 2.1 Environment, Region, Public FQDN & Internal Route 53 Alias Matrix

| Stage | AWS Account & Region | Public FQDN (Browser $\rightarrow$ Akamai) | Internal Route 53 Alias (`*.bngf.local`) | DR Role |
| :--- | :--- | :--- | :--- | :--- |
| **`development`** | `205785239932` (`ca-central-1`) | `informational-development.apis.nbc.ca` | `apis-development.3032.npr.aws.bngf.local` | Single-Region |
| **`staging`** | `205785239932` (`ca-central-1`) | `informational-staging.apis.nbc.ca` | `apis-staging.3032.npr.aws.bngf.local` | Single-Region |
| **`production`** | `624221753672` (`ca-central-1`) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` | **Active Primary** |
| **`production-dr`** | `624221753672` (`eu-west-1`) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` *(DR Target)* | **Warm Standby** (Activated via F5 / Route 53 GTM failover) |

### 2.2 End-to-End 2-Hop TLS Handshake Sequence

```mermaid
sequenceDiagram
    autonumber
    participant Browser as Visitor Browser (nbc.ca)
    participant Akamai as Akamai Edge (CDN / WAF)
    participant F5 as Corporate F5 BIG-IP (L4 SSL Pass-Through)
    participant R53 as Route 53 Private Zone (3032.*.aws.bngf.local)
    participant APIGW as API Gateway HTTP API v2 (04-api)
    participant S3_TS as S3 mTLS Truststore (truststore.pem)
    participant SubLambda as submits-handler (03-compute)

    Note over Browser,Akamai: TLS HOP 1 (Public Internet — Terminated at Akamai Edge)
    Browser->>Akamai: 1. HTTPS POST https://informational.apis.nbc.ca/submits
    Note over Akamai: Enforces WAF, Bot/DDoS rules, rewrites Host/SNI to<br/>apis.3032.prd.aws.bngf.local & attaches Client Cert

    Note over Akamai,APIGW: TLS HOP 2 (Zero-Trust mTLS via NBC Internal PKI — F5 is L4 Pass-Through!)
    Akamai->>F5: 2. Encrypted mTLS TCP Stream (SNI: apis.3032.prd.aws.bngf.local)
    F5->>R53: 3. Resolve apis.3032.prd.aws.bngf.local
    R53-->>F5: Returns Regional API Gateway Custom Domain Target (d-xxx.execute-api...)
    F5->>APIGW: 4. L4 TCP Pass-Through (No TLS termination on F5)
    APIGW->>S3_TS: 5. Validate Client Cert Chain against pinned truststore.pem (BNC_NBC_ROOT_CA_G2)
    APIGW->>SubLambda: 6. Synchronous Invoke (AWS_PROXY Payload Format v2.0)
    SubLambda-->>Browser: 7. HTTP 202 JSON { "submission_id": "550e8400-...", "status": "PENDING" }
```

---

## 3. API Gateway HTTP API v2, Certificates & CORS Specification (`04-api`)

### 3.1 Certificate Chain & S3 Truststore Layout
```text
terraform/modules/api/certs/
├── ca-chain/
│   ├── BNC_NBC_ROOT_CA_G2.crt        # NBC Internal Root CA
│   ├── BNC_NBC_SSL_CA_G2.crt         # NBC Internal Intermediate CA
│   └── BNC_NBC_TLS_CA1_RSA_G2.crt    # NBC Internal Issuing TLS CA
├── development/apis-development.crt
├── staging/apis-staging.crt
└── prod/apis-prod.crt                # Deployed to ACM in both ca-central-1 and eu-west-1
```
* **S3 Truststore Bucket:** Provisioned via LZ2 `terraform-aws-s3-bucket/aws` (`v15.0.0`) with `kms_shared_enabled = true` and object versioning enabled. `aws_apigatewayv2_domain_name` pins both `truststore_uri` and `truststore_version`.
* **Disabling Default Execute-API URL:** `disable_execute_api_endpoint = true` is set on `aws_apigatewayv2_api` so no traffic can bypass the mTLS Custom Domain.
* **Phase-2 mTLS Hardening Backlog:** See [`POTENTIAL_IMPROVEMENTS.md` (`PI-02`)](../POTENTIAL_IMPROVEMENTS.md) for Akamai client certificate `subjectDN` pinning, ACM `ownership_verification_certificate_arn`, and `403` synthetic monitoring.

### 3.2 CORS, Throttling & Route Specification

| Parameter | Configured Value | Architectural Purpose |
| :--- | :--- | :--- |
| **Routes** | `POST /submits` (and `/forms/submit`), `GET /health` | Explicit routes only; unmatched routes rejected at gateway (`$0` Lambda cost). |
| **`cors_configuration`** | `allow_origins = var.cors_allowed_origins` (`https://www.nbc.ca`, `https://nbc.ca`, stage origins — replaces wildcard `["*"]`)<br/>`allow_methods = ["POST", "GET", "OPTIONS"]`<br/>`allow_headers = ["content-type", "x-correlation-id", "x-recaptcha-token", "x-datadog-trace-id", "x-datadog-parent-id"]`<br/>`max_age = 3600` | Handled natively by HTTP API v2 without invoking Lambda on `OPTIONS` preflights. |
| **Stage Throttling (`Profile B`)** | `throttling_rate_limit = 20` RPS<br/>`throttling_burst_limit = 30` | Protects `submits-handler` (`reserved_concurrent_executions = 30`) and DynamoDB from floods. |
| **Enable Flag (`var.enable_api`)** | Set `enable_api = true` across all 4 stages (`development`, `staging`, `production`, `production-dr`) | *(Fixes current repo state where `enable_api` was still `false` in `production` and `production-dr`).* |

---

## 4. Private VPC Networking, Regional Parameterization & Merged CA Bundle (`3032-nbc.yaml`)

Because AWS Subnets, Security Groups, and VPC Endpoint Prefix Lists are strictly **regional resources**, all network IDs in `03-compute` and `3032-nbc.yaml` are parameterized via a region-keyed map (`var.regional_network_config[local.region]`):

| Environment / Region | Private `shared-1` Subnets (`subnet_ids`) | Lambda Security Group | VPC Interface Endpoint SG | DynamoDB Gateway Prefix List |
| :--- | :--- | :--- | :--- | :--- |
| **Non-Prod (`ca-central-1`)** | `subnet-05cd45adcd7d3906b`, `subnet-06e87b90d76de279b`, `subnet-06c832a339ca907c1` | `digitalcontent-3032-sgr-npr-lambda` | `sg-090113f4819e80e7f` | `pl-4ea54027` |
| **Prod Primary (`ca-central-1`)** | `var.regional_network_config["ca-central-1"].subnet_ids` | `digitalcontent-3032-sgr-prd-lambda` (`ca-central-1`) | `sg-0118e1bfde17a0179` (`ca-central-1`) | `pl-4ea54027` |
| **Prod DR (`eu-west-1`)** | `subnet-0948c252954f70c52`, `subnet-03780ba2c99badfda`, `subnet-0b54ee1a306bc4153` | `digitalcontent-3032-sgr-prd-lambda` (`eu-west-1`) | `var.regional_network_config["eu-west-1"].vpce_sg_id` | `pl-6fa54006` |

### 4.1 Egress Reachability Matrix (`firewall-as-code/manifests/3032/{npr,prd}/3032-nbc.yaml`)

| Egress Rule / Alias | Protocol / Port | Target Destination | Which `03-compute` Lambdas Use It? | Default TLS Root CA Presented |
| :--- | :--- | :--- | :--- | :--- |
| **`vpc_endpoint_gateway_dynamodb`** | `tcp/443` | DynamoDB Gateway VPC Endpoint prefix list (`pl-4ea54027` in `ca-central-1`, `pl-6fa54006` in `eu-west-1`) | `submits-handler`, `stream-processor`, `oauth-token-fetcher` (Zero internet traversal; `$0/GB` Gateway Endpoint). | **Amazon Trust Services Root CA** |
| **`vpc_endpoint_interface`** | `tcp/443` | Shared VPC Interface Endpoint SG covering **KMS, STS, Lambda, SQS, Logs** | All Lambdas (`kms:Decrypt`, `sts:AssumeRole` for Vault, `lambda:InvokeFunction` fan-out, `sqs:SendMessage` to `stream-dlq`). | **Amazon Trust Services Root CA** |
| **`vault`** | `tcp/443` | HashiCorp Vault clusters (`vault-aws-nonprod.res.bngf.local` / `vault-aws.prd.bngf.local`) | `submits-handler`, `oauth-token-fetcher`, `ses-email-sender` (when `VAULT_IAM_KEYS` mode is active). | **NBC Internal Root CA (`bnc-root-ca-g2.pem`)** |
| **`direct2Internet` (via Checkpoint / CloudGuard)** | `tcp/443` | All public IPv4 blocks inspected by Checkpoint Firewall (TLS re-signed with **`bnc-root-ca-g2`** + FQDN allow-list) | • `submits-handler` $\rightarrow$ `www.google.com/recaptcha/api/siteverify`<br/>• `oauth-token-fetcher` $\rightarrow$ Okta (`sys*.bnc.ca`) & Salesforce (`*.my.salesforce.com`)<br/>• `ccm-email-sender` $\rightarrow$ Bank CCM (`marketing*.apis.bnc.ca`)<br/>• `ses-email-sender` $\rightarrow$ AWS SES (`email.<region>.amazonaws.com`) | **NBC Internal Root CA (`bnc-root-ca-g2.pem`)** |

> [!IMPORTANT]
> **Merged CA Trust Bundle (`combined-ca-bundle.pem` = `certifi` + `bnc-root-ca-g2.pem`):**
> Because Lambdas connect to **both** AWS VPC Interface/Gateway Endpoints (which present **Amazon Trust Services** certificates) and corporate/CloudGuard-inspected endpoints (which present certificates re-signed by **`bnc-root-ca-g2.pem`**), setting `SSL_CERT_FILE` or `AWS_CA_BUNDLE` to `bnc-root-ca-g2.pem` alone would break `boto3` VPC Endpoint calls!
> Every Lambda `.zip` therefore builds a concatenated **`certs/combined-ca-bundle.pem`** (`cat $(python3 -m certifi) certs/bnc-root-ca-g2.pem > certs/combined-ca-bundle.pem`) and sets:
> - `SSL_CERT_FILE = "/var/task/certs/combined-ca-bundle.pem"`
> - `AWS_CA_BUNDLE = "/var/task/certs/combined-ca-bundle.pem"`
> This guarantees 100% TLS verification across both `boto3` (DynamoDB, KMS, STS, SQS, SES) and `urllib3.PoolManager` (reCAPTCHA, Vault, Okta, CCM, Salesforce).
