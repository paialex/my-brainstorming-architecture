# Potential Architectural Improvements & Phase-2 Backlog (`AppID 3032`)

> **Purpose:** This document captures **four high-value architectural enhancements** identified during the Multi-Model Architecture Review Forum ([`discussion.md`](./discussion.md)) that are intentionally deferred from the immediate baseline release (`Items 8, 9, 11, and 12`). Each item includes a complete, implementation-ready specification so it can be adopted in a future sprint with zero redesign.

---

## 📋 Summary Matrix of Deferred Improvements

| ID | Forum Refs | Domain | Title | Primary Benefit | Estimated Effort |
|---|---|---|---|---|---|
| **PI-01** | `F-12`, `F-21`, `F-30` | Part 3 / SES (`6400`) | **Cross-Account SES v2 Governance, Delegate Account Readiness & Bounce Feedback Loop** | Prevents `MessageRejected` sandbox failures upon switching `SES_AUTH_MODE="IAM_ROLE"` and protects account reputation (`bounce_rate < 5%`). | Low (1–2 days + Account `6400` coordination) |
| **PI-02** | `F-07`, `F-08`, `F-35` | Part 1 / Ingress mTLS | **Ingress mTLS Deep Hardening: Akamai Client Cert Pinning, ACM Ownership Prerequisite & `403` / Synthetic Monitoring** | Blocks non-Akamai enterprise certificates from invoking API Gateway (`$0` cost) and alerts on mTLS `403` failures that bypass `5xx` monitors. | Low (1 day) |
| **PI-03** | `F-29`, `F-37` | Part 2 / Ingestion | **Client-Side Ingress Idempotency (`X-Idempotency-Key` + Deterministic `uuid5` + Pre-reCAPTCHA Check)** | Eliminates duplicate submissions from browser double-clicks or edge retries without consuming single-use Google reCAPTCHA tokens twice. | Low–Medium (Requires optional/mandatory AEM header) |
| **PI-04** | `F-04`, `F-06`, `F-17`, `F-32` | Part 2 / Storage & DR | **Sparse GSI (`GSI_PendingWork`) for 30-Day Backlog Discovery, DLQ ID Resolution & Gateway-Endpoint DR Reconciliation** | Replaces 24h DynamoDB Stream scraping with a `$0.15/mo` Sparse GSI queryable over the free DynamoDB Gateway VPC Endpoint (`pl-*`), saving `$22/mo` per region on Streams Interface Endpoints. | Medium (Requires `boundaries.yaml` index ARN update) |

---

## 1. `PI-01`: Cross-Account SES v2 Governance, Delegate Account Readiness & Bounce Feedback Loop (`F-12`, `F-21`, `F-30`)

### 1.1 Context & Problem Statement
1. **IAM Action Prefix vs SDK Client (`F-12`):** Even when `ses-email-sender` uses `boto3.client("sesv2").send_email(...)`, the AWS IAM service authorization prefix for Amazon SES v2 is **`ses:SendEmail`** (an IAM action named `sesv2:SendEmail` does not exist). Furthermore, in Central SES Account `6400`'s Identity Sending Authorization Policy, direct cross-account role calls must be scoped via `Principal: {"AWS": "arn:aws:iam::624221753672:root"}` + `Condition: {"ArnEquals": {"aws:PrincipalArn": "<role_arn>"}}` rather than `aws:SourceArn` (which applies only to service-to-service invocations).
2. **Delegate Account Sandbox, Quota & Reputation Shift (`F-21`):** Per AWS SES Sending Authorization rules, when switching `SES_AUTH_MODE` from `"VAULT_IAM_KEYS"` (which authenticates as an IAM User inside Central Account `6400`) to `"IAM_ROLE"` (which authenticates as the `3032` Lambda execution role in Account `205785239932` / `624221753672`), **SES sandbox status, daily sending quotas, bounce/complaint reputation, and billing shift to the delegate account (`3032`)** in both `ca-central-1` and `eu-west-1`. If Account `624221753672` is still in the SES Sandbox in either region, sends to external customer emails will fail with HTTP `400 MessageRejected`.
3. **Bounce & Complaint Reputation Protection (`F-30`):** AWS automatically places an SES account under review at a `5%` bounce rate and suspends sending at `10%`. Public forms inevitably receive mistyped customer email addresses.

### 1.2 Target Specification (When Adopted)

#### A. Central Account (`6400`) Identity Sending Authorization Policy
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowApp3032ProdDelegateRole",
      "Effect": "Allow",
      "Principal": {
        "AWS": "arn:aws:iam::624221753672:root"
      },
      "Action": [
        "ses:SendEmail",
        "ses:SendRawEmail"
      ],
      "Resource": "arn:aws:ses:ca-central-1:<6400-account-id>:identity/bnc.ca",
      "Condition": {
        "ArnEquals": {
          "aws:PrincipalArn": "arn:aws:iam::624221753672:role/Custom-digitalcontent-3032-prd-ses"
        },
        "StringEquals": {
          "ses:FromAddress": "sa-3032-support-prod-aem@bnc.ca"
        }
      }
    }
  ]
}
```
*(Replicate statement for `eu-west-1` and non-prod account `205785239932`.)*

#### B. Pre-Cutover Delegate Account Readiness Checklist
Before setting `SES_AUTH_MODE = "IAM_ROLE"`:
1. Run `aws sesv2 get-account --region ca-central-1` and `--region eu-west-1` in Account `624221753672` and confirm:
   - `"ProductionAccessEnabled": true` (out of SES Sandbox in both regions).
   - `"SendQuota.Max24HourSend" >= 10000`.
2. Ensure all `sender` / `sender_override` addresses in `ses-mappings.json` belong to verified identities (`@bnc.ca` or `@cloudbnc.ca`).

#### C. SES v2 Configuration Set & Datadog Reputation Monitor
- Provision `aws_sesv2_configuration_set` (`digitalcontent-3032-ses-${stage}`) in `ca-central-1` and `eu-west-1` with reputation metrics enabled and pass `ConfigurationSetName` in `sesv2.send_email(...)`.
- Add a Datadog P1 monitor on `max(last_15m):avg:aws.ses.reputation.bounce_rate{aws_account:624221753672} > 0.05`.

---

## 2. `PI-02`: Ingress mTLS Deep Hardening — Akamai Client Cert Pinning, ACM Ownership Prerequisite & `403` Monitoring (`F-07`, `F-08`, `F-35`)

### 2.1 Context & Problem Statement
1. **Enterprise Root CA Broad Trust (`F-08`):** Because `truststore.pem` in S3 trusts the corporate root CA (`BNC_NBC_ROOT_CA_G2`), any internal application or workstation with a valid certificate issued by the bank's PKI could theoretically satisfy the API Gateway mTLS handshake and bypass Akamai WAF over the internal network.
2. **ACM Ownership Verification Prerequisite (`F-07`):** AWS API Gateway custom domains configured with mTLS and an **imported certificate** (signed by internal PKI) require an `ownership_verification_certificate_arn` issued by ACM.
3. **Blindness of `5xx` Monitors to mTLS Handshake / Auth Rejections (`F-35`):** When an mTLS client certificate expires or fails validation at API Gateway HTTP API v2, the gateway returns **HTTP `403 Forbidden`** (not `5xx`). Consequently, a `5xx > 2%` monitor will not fire during a 100% mTLS certificate outage.

### 2.2 Target Specification (When Adopted)

#### A. Zero-Cost Client Certificate Subject/Issuer Pinning in `submits-handler` (`F-08`)
API Gateway HTTP API v2 forwards the verified client certificate metadata to `submits-handler` in Payload Format `2.0` under `event["requestContext"]["authentication"]["clientCert"]`. Add a zero-cost check at the top of `submits-handler`:
```python
ALLOWED_CLIENT_SUBJECT_DNS = set(
    os.environ.get("ALLOWED_MTLS_SUBJECT_DNS", "").split("|")
)

def verify_akamai_client_cert(event: dict) -> bool:
    if not ALLOWED_CLIENT_SUBJECT_DNS:
        return True
    client_cert = (
        event.get("requestContext", {})
        .get("authentication", {})
        .get("clientCert", {})
    )
    subject_dn = client_cert.get("subjectDN", "")
    return subject_dn in ALLOWED_CLIENT_SUBJECT_DNS
```
If `verify_akamai_client_cert(event)` returns `False`, immediately return `HTTP 403 Forbidden` (`AkamaiClientIdentityDenied`) before running reCAPTCHA or DynamoDB writes.

#### B. Custom Domain ACM Ownership Certificate (`F-07`)
Document the exact `ownership_verification_certificate_arn` in `04-api` Terraform variables alongside `certificate_arn` for the regional custom domain.

#### C. Gateway `403` & Synthetic `/health` Monitor (`F-35`)
- Add API Gateway access log fields `$context.status`, `$context.error.responseType`, and `$context.identity.clientCert.serialNumber`.
- Add a Datadog monitor alerting when API Gateway `4xx` (`status:403`) spikes above `10%` of total requests over 5 minutes, plus a 60-second synthetic `GET /health` check through Akamai $\rightarrow$ F5 $\rightarrow$ API Gateway.

---

## 3. `PI-03`: Client-Side Ingress Idempotency (`X-Idempotency-Key` + Pre-reCAPTCHA Lookup) (`F-29`, `F-37`)

### 3.1 Context & Problem Statement
1. **Duplicate Submissions on Double-Click / Edge Retry (`F-29`):** Currently, `submits-handler` generates a fresh server-side `UUIDv4` (`submission_id`) on every `POST /submits`. If a user double-clicks the submit button or a mobile network retries after a dropped response, two distinct `submission_id` rows are inserted into `form-submits`, triggering duplicate emails and CRM leads.
2. **Interaction with Single-Use Google reCAPTCHA Tokens (`F-37`):** Google reCAPTCHA tokens are single-use (`timeout-or-duplicate` on second call). If Request A verifies the reCAPTCHA token and saves the item to DynamoDB, but the HTTP response is lost, Retry B (carrying the same payload and reCAPTCHA token) will fail at Google `siteverify` unless `submits-handler` checks DynamoDB **before** calling Google reCAPTCHA.

### 3.2 Target Specification (When Adopted)
1. **Optional/Mandatory `X-Idempotency-Key` Header:**
   - Allow `x-idempotency-key` in API Gateway HTTP API v2 `cors_configuration.allow_headers`.
   - If the frontend supplies a valid UUIDv4 in `X-Idempotency-Key`, compute deterministic `submission_id = str(uuid5(APP3032_NAMESPACE, f"{stage}:{form_type}:{client_key}"))` and `request_sha256 = sha256(canonical_payload_bytes)`.
   - (If omitted by legacy forms, fall back to standard `uuid4()`.)
2. **Pre-reCAPTCHA Idempotency Check (`F-37`):**
   - When `X-Idempotency-Key` is present, execute `GetItem(Key={"submission_id": submission_id}, ConsistentRead=True)` **before** calling Google reCAPTCHA:
     - If item exists and `existing.request_sha256 == incoming.request_sha256`: return `HTTP 202 Accepted` with the existing `submission_id` immediately (0 reCAPTCHA calls, 0 duplicate writes).
     - If item exists and `existing.request_sha256 != incoming.request_sha256`: return `HTTP 409 Conflict` (`IdempotencyKeyReuse`).
     - If item does not exist: verify Google reCAPTCHA, then execute `PutItem` with `ConditionExpression="attribute_not_exists(submission_id)"`.

---

## 4. `PI-04`: Sparse GSI (`GSI_PendingWork`) for 30-Day Backlog Discovery, DLQ ID Resolution & Gateway-Endpoint DR Reconciliation (`F-04`, `F-06`, `F-17`, `F-32`)

### 4.1 Context & Problem Statement
In the baseline Zero-GSI design:
1. **SQS DLQ Metadata Only (`F-04`):** When a DynamoDB Stream record exhausts its retries, Lambda ESM sends **only shard/sequence metadata** (`shardId`, `sequenceNumber`) to `stream-dlq`, not the `submission_id` or payload. After the 24-hour stream retention window expires, finding the failed `submission_id` without a GSI is impossible because `3032LambdaExecutionBoundary` forbids `dynamodb:Scan`.
2. **24-Hour Horizon & Missing VPC Endpoint for Stream-Based DR (`F-06`, `F-17`):** The `Option 3A` DR reconciler script calls `DescribeStream` / `GetRecords` from inside the private VPC in `eu-west-1`. However, the free DynamoDB Gateway VPC Endpoint (`pl-*`) only supports the DynamoDB **Table API**, not the **Streams API** (`com.amazonaws.<region>.dynamodb-streams` requires a paid PrivateLink Interface Endpoint costing `~$22/month` per region), and stream records vanish after 24 hours.
3. **Zero Backlog Visibility (`F-32`):** Without a GSI, the platform cannot query how many items are currently stuck in `PENDING`, `PARTIAL_FAILURE`, or `FAILED_PERMANENT`.

### 4.2 Target Specification (When Adopted)

#### A. Sparse GSI Definition on `form-submits`
- **Index Name:** `GSI_PendingWork`
- **Partition Key:** `pending_bucket (S)` — populated as `"<execution_region>#INCOMPLETE"` (e.g., `"ca-central-1#INCOMPLETE"`) whenever an item is in `PENDING`, `PARTIAL_FAILURE`, or `FAILED_PERMANENT`.
- **Sort Key:** `updated_at (S)` (ISO-8601 UTC timestamp).
- **Projection:** `INCLUDE` (`[status, form_type, origin_region, execution_region, services_status]`).
- **Auto-Eviction on Completion (`$0` Storage for Completed Items):**
  - When `stream-processor` transitions an item to `status = "COMPLETED"`, its consolidated `UpdateItem` executes:
    `REMOVE pending_bucket, payload`
  - Because `99.9%` of items complete within `< 2 seconds`, completed items are physically removed from `GSI_PendingWork`, resulting in **0 bytes of long-term GSI storage** and an estimated monthly GSI write cost of **`~$0.15/month`** at 50,000 submissions/month.

#### B. Required Enroller Permissions Boundary Update (`boundaries.yaml`)
To allow `Query` on `GSI_PendingWork`, add the `/index/GSI_PendingWork` ARN to `permissions-as-code/permissions/3032/policies/boundaries.yaml`:
```yaml
- Sid: DynamoDBTableAndSparseIndexAccess
  Effect: Allow
  Action:
    - dynamodb:GetItem
    - dynamodb:PutItem
    - dynamodb:UpdateItem
    - dynamodb:Query
  Resource:
    - !Sub "arn:aws:dynamodb:${AWS::Region}:${AWS::AccountId}:table/digitalcontent-*-storage-submits"
    - !Sub "arn:aws:dynamodb:${AWS::Region}:${AWS::AccountId}:table/digitalcontent-*-storage-submits/index/GSI_PendingWork"
```

#### C. Simplified DR Reconciler & DLQ Recovery (Over Free Gateway VPC Endpoint)
With `GSI_PendingWork`, the DR reconciler in `eu-west-1` no longer calls `DescribeStream` / `GetRecords`:
- It executes `table.query(IndexName="GSI_PendingWork", KeyConditionExpression=Key("pending_bucket").eq("ca-central-1#INCOMPLETE"))` over the **existing free DynamoDB Gateway VPC Endpoint (`pl-6fa54006`)**.
- For each incomplete item, it updates `status = "DR_RETRY"`, `execution_region = "eu-west-1"`, and `pending_bucket = "eu-west-1#INCOMPLETE"`, working across the **entire 30-day TTL window**!
