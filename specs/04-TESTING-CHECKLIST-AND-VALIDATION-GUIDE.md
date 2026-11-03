# 04 — Testing Checklist & Agent Validation Runbook (`AppID 3032`)

> **Instructions for the Validation Agent:**  
> Execute the tests below sequentially against the deployed infrastructure. Record each test result in the final **Verification Summary Scorecard**. Every test must produce a **PASS** for the ingress layer to be certified for production.

---

## 🛠️ Prerequisites & Test Environment Setup

Before starting the test suite, ensure your test harness or bastion host has:
1. Network connectivity to NBC's Private VPC (`shared-1`) or internal network where `*.aws.bngf.local` resolves.
2. The internal Root/Issuing CA bundle: `truststore.pem` (or `BNC_NBC_ROOT_CA_G2.crt`).
3. The valid enterprise client certificate and private key issued by NBC PKI (as provisioned for Akamai Edge Hop 2 / runner):
   - `client.crt`
   - `client.key`
4. (Optional) An untrusted / rogue client certificate to verify rejection:
   - `untrusted-client.crt`
   - `untrusted-client.key`

Set environment variables:
```bash
export STAGE="development"
export INTERNAL_DOMAIN="apis-${STAGE}.3032.npr.aws.bngf.local"
export RAW_API_ENDPOINT="https://<api-id>.execute-api.ca-central-1.amazonaws.com" # From Terraform output
export CLIENT_CERT="client.crt"
export CLIENT_KEY="client.key"
export CA_CERT="terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt"
```

---

## 📋 Comprehensive Ingress Test Suite

### Test Suite 1: Route 53 DNS Resolution Verification

#### Test 1.1: Resolve Internal Domain to Regional API Gateway Alias
```bash
dig +short ${INTERNAL_DOMAIN}
# or
nslookup ${INTERNAL_DOMAIN}
```
- **Expected Result:** Resolves to internal/regional IPs or the regional API Gateway custom domain target (`d-*.execute-api.ca-central-1.amazonaws.com`).
- **Pass Criteria:** Return code `0`, non-empty IP/CNAME result.

---

### Test Suite 2: Default Endpoint Bypass Lockdown (`disable_execute_api_endpoint`)

To guarantee that no attacker can bypass Akamai WAF and mTLS by hitting the raw AWS execute-api endpoint:

#### Test 2.1: Direct Call to Raw execute-api URL
```bash
curl -k -s -o /dev/null -w "%{http_code}" \
  "${RAW_API_ENDPOINT}/health"
```
- **Expected Result:** **HTTP `403 Forbidden`** (API Gateway returns `{"message":"Forbidden"}`).
- **Pass Criteria:** HTTP Status == `403`.

---

### Test Suite 3: Zero-Trust Mutual TLS (mTLS) Handshake Verification

#### Test 3.1: Valid mTLS Client Certificate on `GET /health`
```bash
curl -s -w "\nHTTP_STATUS:%{http_code}\n" \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert client.crt \
  --key client.key \
  "https://${INTERNAL_DOMAIN}/health"
```
- **Expected Result:**
  - HTTP Status: **`200 OK`**
  - Response Body JSON:
    ```json
    {
      "status": "HEALTHY",
      "app_id": "3032",
      "stage": "development",
      "mtls_authenticated": true
    }
    ```
- **Pass Criteria:** HTTP Status == `200` and `mtls_authenticated == true`.

#### Test 3.2: Valid mTLS Client Certificate on `POST /submits`
```bash
curl -s -w "\nHTTP_STATUS:%{http_code}\n" \
  -X POST \
  -H "Content-Type: application/json" \
  -d '{"form_type": "contact_us", "first_name": "Jean", "email": "jean@example.com"}' \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert client.crt \
  --key client.key \
  "https://${INTERNAL_DOMAIN}/submits"
```
- **Expected Result:**
  - HTTP Status: **`200 OK`**
  - Response Body JSON:
    ```json
    {
      "message": "Hello World from submits-handler!",
      "app_id": "3032",
      "submission_status": "MOCK_ACCEPTED",
      "mtls": {
        "authenticated": true,
        "subject": "CN=akamai-ingress-3032.nbc.ca,..."
      }
    }
    ```
- **Pass Criteria:** HTTP Status == `200` and `mtls.authenticated == true`.

#### Test 3.3: Missing Client Certificate (Unauthenticated Connection)
```bash
curl -s -w "\nHTTP_STATUS:%{http_code}\n" \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  "https://${INTERNAL_DOMAIN}/health"
```
- **Expected Result:** Connection rejected during TLS handshake, or **HTTP `403 Forbidden`** (`MUTUAL_TLS_VALIDATION_FAILED`).
- **Pass Criteria:** Curl exit code `35` (TLS connect error) or HTTP Status == `403`.

#### Test 3.4: Untrusted Client Certificate (Rogue / Public CA)
```bash
curl -s -w "\nHTTP_STATUS:%{http_code}\n" \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert untrusted-client.crt \
  --key untrusted-client.key \
  "https://${INTERNAL_DOMAIN}/health"
```
- **Expected Result:** TLS handshake terminated with an alert (`unknown ca` or `bad certificate`), or **HTTP `403 Forbidden`**.
- **Pass Criteria:** Handshake failure or HTTP Status == `403`.

---

### Test Suite 4: Route Mapping & HTTP Method Enforcement

#### Test 4.1: Alias Route `POST /forms/submit`
```bash
curl -s -w "\nHTTP_STATUS:%{http_code}\n" \
  -X POST \
  -H "Content-Type: application/json" \
  -d '{"test": true}' \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert client.crt \
  --key client.key \
  "https://${INTERNAL_DOMAIN}/forms/submit"
```
- **Expected Result:** HTTP Status **`200 OK`**.
- **Pass Criteria:** HTTP Status == `200`.

#### Test 4.2: Invalid Method on Submits Route (`GET /submits`)
```bash
curl -s -w "\nHTTP_STATUS:%{http_code}\n" \
  -X GET \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert client.crt \
  --key client.key \
  "https://${INTERNAL_DOMAIN}/submits"
```
- **Expected Result:** HTTP Status **`404 Not Found`** (API Gateway rejects unmapped route directly) or **`405 Method Not Allowed`**.
- **Pass Criteria:** HTTP Status in `[404, 405]`.

#### Test 4.3: Unmapped Path (`POST /random-unmapped-endpoint`)
```bash
curl -s -w "\nHTTP_STATUS:%{http_code}\n" \
  -X POST \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert client.crt \
  --key client.key \
  "https://${INTERNAL_DOMAIN}/random-unmapped-endpoint"
```
- **Expected Result:** HTTP Status **`404 Not Found`** returned directly by API Gateway (**`$0.00` Lambda invocation cost**).
- **Pass Criteria:** HTTP Status == `404`.

---

### Test Suite 5: CORS Preflight Verification

#### Test 5.1: Valid Origin CORS Preflight (`OPTIONS /submits`)
```bash
curl -s -I \
  -X OPTIONS \
  -H "Origin: https://www.nbc.ca" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type,x-correlation-id" \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert client.crt \
  --key client.key \
  "https://${INTERNAL_DOMAIN}/submits"
```
- **Expected Headers:**
  - `access-control-allow-origin: https://www.nbc.ca`
  - `access-control-allow-methods: POST, GET, OPTIONS` (or containing POST)
  - `access-control-max-age: 3600`
- **Pass Criteria:** HTTP Status == `200` or `204`, and `access-control-allow-origin: https://www.nbc.ca` is present.

#### Test 5.2: Disallowed Origin CORS Preflight
```bash
curl -s -I \
  -X OPTIONS \
  -H "Origin: https://malicious-site.com" \
  -H "Access-Control-Request-Method: POST" \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert client.crt \
  --key client.key \
  "https://${INTERNAL_DOMAIN}/submits"
```
- **Expected Result:** Header `access-control-allow-origin` is **NOT** present or does not match `malicious-site.com`.
- **Pass Criteria:** Origin header is omitted.

---

### Test Suite 6: Profile B Throttling & Burst Verification

API Gateway is configured with `throttling_rate_limit = 20` RPS and `throttling_burst_limit = 30`.

#### Test 6.1: Rapid Flood Test (50 Concurrent Requests)
Run a rapid burst of 50 requests in parallel:
```bash
seq 1 50 | xargs -n 1 -P 10 curl -s -o /dev/null -w "%{http_code}\n" \
  -X POST \
  -H "Content-Type: application/json" \
  -d '{"ping": true}' \
  --cacert terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
  --cert client.crt \
  --key client.key \
  "https://${INTERNAL_DOMAIN}/submits" | sort | uniq -c
```
- **Expected Result:**
  - Approximately 30 requests return `200`.
  - The remaining requests return **HTTP `429 Too Many Requests`**.
- **Pass Criteria:** At least one HTTP `429` is returned during a burst > 30, proving rate limiting is active.

---

### Test Suite 7: CloudWatch Access Logging & mTLS Metadata Audit

#### Test 7.1: Verify Structured JSON Log Record
Check the latest CloudWatch Log events in `/aws/apigateway/digitalcontent-${STAGE}-api`:
```bash
aws logs tail "/aws/apigateway/digitalcontent-${STAGE}-api" \
  --region ca-central-1 \
  --format short
```
- **Expected Fields in Log Event:**
  - `"status": 200`
  - `"routeKey": "POST /submits"`
  - `"mtlsSubjectDN": "CN=akamai-ingress-3032.nbc.ca,..."`
  - `"mtlsIssuerDN": "CN=BNC_NBC_TLS_CA1_RSA_G2,..."`
- **Pass Criteria:** JSON log event contains valid `mtlsSubjectDN` and `mtlsIssuerDN`.

---

## 📊 Verification Summary Scorecard (Agent Output Format)

The validation agent must fill out this scorecard upon completing the tests:

| Test ID | Test Description | Target Endpoint | Expected Result | Actual Result | Status (`PASS` / `FAIL`) |
|---|---|---|---|---|---|
| **1.1** | Route 53 DNS Resolution | `apis*.3032.*.bngf.local` | Resolves to API Gateway Alias | | |
| **2.1** | Direct execute-api URL Bypass | Raw `*.execute-api.*` | HTTP `403 Forbidden` | | |
| **3.1** | Valid mTLS on `GET /health` | `/health` | HTTP `200` (`mtls_authenticated=true`) | | |
| **3.2** | Valid mTLS on `POST /submits` | `/submits` | HTTP `200` (`MOCK_ACCEPTED`) | | |
| **3.3** | Missing Client Certificate | `/health` | TLS Alert or HTTP `403` | | |
| **3.4** | Untrusted Client Certificate | `/health` | TLS Alert or HTTP `403` | | |
| **4.1** | Alias Route `POST /forms/submit`| `/forms/submit` | HTTP `200 OK` | | |
| **4.2** | Invalid Method `GET /submits` | `/submits` | HTTP `404` or `405` | | |
| **4.3** | Unmapped Route | `/random-path` | HTTP `404 Not Found` | | |
| **5.1** | Valid CORS Preflight | `OPTIONS /submits` | Allow-Origin: `https://www.nbc.ca` | | |
| **5.2** | Disallowed CORS Preflight | `OPTIONS /submits` | No Allow-Origin header | | |
| **6.1** | Profile B Throttling Flood | Burst > 30 requests | HTTP `429 Too Many Requests` | | |
| **7.1** | CloudWatch Access Logs | Log Group Audit | Logs show `mtlsSubjectDN` | | |
