# 01 — Networking & Ingress Technical Specification (`AppID 3032`)

> **Component:** Networking, Edge Ingress, Route 53 Private DNS, API Gateway HTTP API v2 & Mock Lambda  
> **AppID:** `3032` (`digitalcontent`)  
> **Environments:** Non-Production (`205785239932`) & Production (`624221753672`)  
> **Regions:** `ca-central-1` (Primary) & `eu-west-1` (Standby DR)

---

## 1. Architectural Overview & Inbound 2-Hop TLS Model

The ingress architecture enforces a strict **Zero-Trust, 2-Hop TLS** communication model that guarantees:
1. No internet client can ever bypass Akamai Edge WAF or Bot Protection.
2. The Corporate F5 BIG-IP operates purely at **Layer 4 (L4 TCP/SSL Pass-Through)** without decrypting or terminating the TLS stream.
3. Amazon API Gateway HTTP API v2 performs mutual TLS (mTLS) termination, cryptographically verifying the client certificate presented by Akamai against a version-pinned S3 truststore (`truststore.pem`) issued by NBC's Internal Root CA (`BNC_NBC_ROOT_CA_G2`).
4. The default execute-api URL (`https://<api-id>.execute-api.<region>.amazonaws.com`) is **disabled** (`disable_execute_api_endpoint = true`).

```mermaid
sequenceDiagram
    autonumber
    participant Browser as Client Browser (nbc.ca)
    participant Akamai as Akamai Edge (WAF / Bot Manager)
    participant F5 as Corporate F5 BIG-IP (L4 Pass-Through)
    participant R53 as Route 53 Private Zone (*.aws.bngf.local)
    participant APIGW as API Gateway HTTP API v2 (04-api)
    participant S3_TS as S3 mTLS Truststore (truststore.pem)
    participant Lambda as Mock submits-handler (03-compute)

    Note over Browser,Akamai: TLS Hop 1 (Public TLS 1.3 Terminated at Akamai)
    Browser->>Akamai: HTTPS POST https://informational*.apis.nbc.ca/submits
    Note over Akamai: Inspects WAF rules, rewrites Host/SNI to internal FQDN,<br/>attaches NBC Client Certificate

    Note over Akamai,APIGW: TLS Hop 2 (mTLS via NBC Internal PKI — F5 does NOT decrypt!)
    Akamai->>F5: TCP Connect to corporate IP (SNI: apis*.3032.*.aws.bngf.local)
    F5->>R53: DNS Query apis*.3032.*.aws.bngf.local
    R53-->>F5: Regional API Gateway Domain Target (d-xxx.execute-api...)
    F5->>APIGW: L4 TCP Stream Pass-Through (port 443)
    APIGW->>S3_TS: Verify Akamai Client Cert against truststore.pem
    APIGW->>Lambda: Invoke Payload v2.0 (AWS_PROXY)
    Lambda-->>APIGW: {"statusCode": 200, "body": "{\"message\": \"Hello World from submits-handler\"}"}
    APIGW-->>Browser: HTTP 200 OK
```

---

## 2. Environment, Domain & Route 53 Matrix

| Stage | AWS Account | Region | Public FQDN (Akamai Hop 1) | Internal FQDN (Route 53 & API Gateway Hop 2) | Route 53 Private Hosted Zone Name |
|---|---|---|---|---|---|
| **`development`** | `205785239932` | `ca-central-1` | `informational-development.apis.nbc.ca` | `apis-development.3032.npr.aws.bngf.local` | `3032.npr.aws.bngf.local` |
| **`staging`** | `205785239932` | `ca-central-1` | `informational-staging.apis.nbc.ca` | `apis-staging.3032.npr.aws.bngf.local` | `3032.npr.aws.bngf.local` |
| **`production`** | `624221753672` | `ca-central-1` (Primary) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` | `3032.prd.aws.bngf.local` |
| **`production-dr`** | `624221753672` | `eu-west-1` (DR) | `informational.apis.nbc.ca` | `apis.3032.prd.aws.bngf.local` | `3032.prd.aws.bngf.local` |

### 2.1 Route 53 Private Hosted Zone Specification
- **Hosted Zone Status:** **Pre-existing**. The Private Hosted Zones (`3032.npr.aws.bngf.local` in Non-Prod and `3032.prd.aws.bngf.local` in Prod) are provisioned and managed centrally by the NBC Core Network / Cloud Foundation team in the respective VPCs. Terraform does **not** create the zone; it queries it via `data "aws_route53_zone"`.
- **Record Type:** `A` (Alias record created in `04-api`).
- **Record Name:** `apis-${stage}.3032.${env_short}.aws.bngf.local` (e.g., `apis-development.3032.npr.aws.bngf.local`).
- **Target:** API Gateway HTTP API v2 Custom Domain Regional Target (`d-xxxxxxxxxx.execute-api.<region>.amazonaws.com`).
- **Target Hosted Zone ID:** Regional API Gateway Hosted Zone ID (`A1UQ33VDHGFTAN` for `ca-central-1`, `A15ERDAKKBAWSL` for `eu-west-1`).
- **Evaluate Target Health:** `true`.

---

## 3. Certificates & S3 Truststore Technical Contract

### 3.1 Server Certificate (ACM via Landing Zone 2 Module)
- **Domain Name:** `apis-${stage}.3032.${env_short}.aws.bngf.local`
- **Subject Alternative Names (SANs):** `informational-${stage}.apis.nbc.ca`
- **Certificate Authority:** NBC Internal PKI Hierarchy (`BNC_NBC_TLS_CA1_RSA_G2` issuing CA).
- **Deployment Mechanism:** Automated through NBC Landing Zone 2 module `terraform-aws-acm-certificate-automation` (`v4.3.1`).
- **Security Policy:** `TLS_1_2`.

### 3.2 Client Certificate & S3 Truststore
- **Client Certificate:** Pre-existing enterprise client certificates issued by NBC PKI are already configured and provisioned for Akamai Edge and integration testing. No self-signed or mock client certificates are required.
- **Bucket:** `digitalcontent-${stage}-3032-mtls-truststore` (provisioned with SSE-KMS and versioning enabled).
- **Truststore File:** `truststore.pem` containing the NBC Internal Root CA (`BNC_NBC_ROOT_CA_G2.crt`).
- **Configuration on Custom Domain:**
  - `truststore_uri = "s3://${aws_s3_bucket.truststore.id}/truststore.pem"`
  - `truststore_version = aws_s3_object.truststore.version_id` (strictly version-pinned so accidental S3 overwrites never silently break the mTLS boundary).

---

## 4. API Gateway HTTP API v2 Technical Specification (`04-api`)

### 4.1 Core Gateway Properties
- **Engine:** Raw `aws_apigatewayv2_*` Terraform resources (`protocol_type = "HTTP"`).
- **Default Endpoint Bypass Guard:** `disable_execute_api_endpoint = true` (enforces access exclusively through the mTLS custom domain).
- **Stage:** `$default` with `auto_deploy = true`.
- **Access Logging:** Enabled with JSON format sent to CloudWatch Log Group `/aws/apigateway/digitalcontent-${stage}-api-http-v2`.

### 4.2 Routes & Integrations
| Route Key | Integration Type | Integration Target | Throttling | CORS Applied |
|---|---|---|---|---|
| **`POST /submits`** | `AWS_PROXY` (Payload Format `2.0`) | `submits-handler` Mock Lambda | Rate: `20 RPS`, Burst: `30` | Yes |
| **`POST /forms/submit`** | `AWS_PROXY` (Payload Format `2.0`) | `submits-handler` Mock Lambda (Alias route) | Rate: `20 RPS`, Burst: `30` | Yes |
| **`GET /health`** | `AWS_PROXY` (Payload Format `2.0`) | `submits-handler` Mock Lambda | Rate: `20 RPS`, Burst: `30` | Yes |
| **Unmatched Routes** | None | Returns HTTP `404 Not Found` directly from API Gateway at **`$0.00` Lambda cost** | Gateway default | No |

### 4.3 Native CORS Configuration (Zero-Cost Gateway Preflight)
```hcl
cors_configuration {
  allow_origins = [
    "https://www.nbc.ca",
    "https://nbc.ca",
    "https://stage.nbc.ca",
    "https://dev.nbc.ca"
  ]
  allow_methods = ["POST", "GET", "OPTIONS"]
  allow_headers = [
    "content-type",
    "x-correlation-id",
    "x-recaptcha-token",
    "x-idempotency-key",
    "x-datadog-trace-id",
    "x-datadog-parent-id"
  ]
  max_age = 3600
}
```

### 4.4 Throttling Contract (`Profile B`)
```hcl
default_route_settings {
  detailed_metrics_enabled = true
  throttling_rate_limit  = 20
  throttling_burst_limit = 30
}
```

---

## 5. Mock Ingress Lambda Specification (`submits-handler`)

### 5.1 Runtime & Network Constraints
- **Function Name:** `digitalcontent-${stage}-compute-submits-handler`
- **Runtime:** `python3.14`
- **Architecture:** `arm64` (AWS Graviton2)
- **Memory Size:** `256 MB`
- **Timeout:** `15 seconds`
- **Reserved Concurrency:** `30` (paired 1:1 with API Gateway `Profile B` burst limit `30`).
- **VPC Subnets:** `shared-1` Private VPC subnets (`ca-central-1`: `subnet-05cd45adcd7d3906b`, `subnet-06e87b90d76de279b`, `subnet-06c832a339ca907c1`).
- **Security Group:** `digitalcontent-3032-sgr-{npr,prd}-lambda`.
- **Environment Variables:**
  - `STAGE = "${var.stage}"`
  - `APP_ID = "3032"`
  - `SSL_CERT_FILE = "/var/task/certs/combined-ca-bundle.pem"`
  - `AWS_CA_BUNDLE = "/var/task/certs/combined-ca-bundle.pem"`

### 5.2 Mock Python 3.14 Code (`src/submits_handler/handler.py`)

```python
"""
National Bank of Canada — AppID 3032 (digitalcontent)
Mock submits-handler Lambda for Networking & Ingress Validation
"""

import json
import logging
import os
import time

logger = logging.getLogger()
logger.setLevel(logging.INFO)

STAGE = os.environ.get("STAGE", "development")
APP_ID = os.environ.get("APP_ID", "3032")


def lambda_handler(event: dict, context) -> dict:
    start_time = time.time()
    route_key = event.get("routeKey", "UNKNOWN")
    raw_path = event.get("rawPath", "/")
    http_method = (
        event.get("requestContext", {}).get("http", {}).get("method", "GET")
    )
    request_id = (
        event.get("requestContext", {}).get("requestId", "mock-req-id")
    )

    # Extract client cert info forwarded by API Gateway v2 mTLS
    client_cert = (
        event.get("requestContext", {})
        .get("authentication", {})
        .get("clientCert", {})
    )
    subject_dn = client_cert.get("subjectDN", "none")
    issuer_dn = client_cert.get("issuerDN", "none")

    logger.info(
        json.dumps(
            {
                "message": "Ingress request received",
                "stage": STAGE,
                "app_id": APP_ID,
                "requestId": request_id,
                "routeKey": route_key,
                "rawPath": raw_path,
                "method": http_method,
                "mtls_subject": subject_dn,
                "mtls_issuer": issuer_dn,
            }
        )
    )

    # Route 1: Health Check (GET /health)
    if raw_path == "/health" and http_method == "GET":
        return {
            "statusCode": 200,
            "headers": {"Content-Type": "application/json"},
            "body": json.dumps(
                {
                    "status": "HEALTHY",
                    "app_id": APP_ID,
                    "stage": STAGE,
                    "timestamp": int(time.time()),
                    "mtls_authenticated": subject_dn != "none",
                }
            ),
        }

    # Route 2: Form Submission (POST /submits or /forms/submit)
    if http_method == "POST":
        raw_body = event.get("body", "{}")
        body_len = len(raw_body)

        return {
            "statusCode": 200,
            "headers": {
                "Content-Type": "application/json",
                "x-correlation-id": request_id,
            },
            "body": json.dumps(
                {
                    "message": "Hello World from submits-handler!",
                    "app_id": APP_ID,
                    "stage": STAGE,
                    "submission_status": "MOCK_ACCEPTED",
                    "request_id": request_id,
                    "bytes_received": body_len,
                    "latency_ms": round((time.time() - start_time) * 1000, 2),
                    "mtls": {
                        "authenticated": subject_dn != "none",
                        "subject": subject_dn,
                    },
                }
            ),
        }

    # Fallback for unexpected methods
    return {
        "statusCode": 405,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps({"error": "Method Not Allowed"}),
    }
```
