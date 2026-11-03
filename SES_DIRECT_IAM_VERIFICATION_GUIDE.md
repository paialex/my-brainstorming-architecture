# Runbook: How to Verify Direct Cross-Account AWS SES (`6400`) Invocation via Lambda IAM Role (Without HashiCorp Vault)

> **Application:** `3032` (`digitalcontent-aws-infrastructure`)  
> **Target Lambda:** `digitalcontent-<stage>-compute-ses-email-sender`  
> **Goal:** Verify whether `ses-email-sender` can invoke Central AWS SES (`AppID 6400`) directly using its native Lambda Execution Role (`SES_AUTH_MODE = "IAM_ROLE"` + `SourceArn`) instead of loading static IAM user credentials (`AccessKeyId` / `SecretAccessKey`) from HashiCorp Vault (`SES_AUTH_MODE = "VAULT_IAM_KEYS"`).

---

## Why This Matters (Architectural & FinOps Benefits)
1. **Removes HashiCorp Vault Lambda Extension from `ses-email-sender`:** Setting `enable_vault_integration = false` eliminates ~40 MB of extension memory overhead and **cuts cold-start latency by `150–300ms`**.
2. **Eliminates Static IAM User Keys & KMS Calls:** No need to rotate static `AKIA...` keys in Vault or call `kms:Decrypt` on `SES_FALLBACK_CREDENTIALS`.
3. **100% Native AWS Security:** Uses short-lived STS credentials from the Lambda's own execution role + AWS SES Cross-Account Sending Authorization (`SourceArn`).

---

## Step-by-Step Read-Only Verification Procedure

### Step 1: Discover the 12-Digit AWS Account ID of Central SES (`6400`)
Every AWS `AccessKeyId` (`AKIA...`) encodes the 12-digit AWS Account ID of the account that owns it.
Using the existing `AccessKeyId` from Vault (`secret/data/applications/3032/non_production/development/provided/6400/ses/iam/iam-3032-dev-3032-mail-dv`), run this safe, read-only STS command from any authenticated AWS CLI session:

```bash
aws sts get-access-key-info --access-key-id AKIAxxxxxxxxxxxxxxxx
```

**Expected Output:**
```json
{
    "Account": "123456789012"
}
```
Save this 12-digit number as `<6400_CENTRAL_ACCOUNT_ID>`.

---

### Step 2: Check Whether `ses:SendEmail` Is Active in `3032LambdaExecutionBoundary`
In `NBC-Community/enroller-manifests`, `permissions-as-code/permissions/3032/policies/boundaries.yaml` defines `ses:SendEmail` under the `email:` service block, but `enroller/3032.yaml` must include `email` in `cloud_platform_management.services` for that block to be rendered into the active IAM boundary policy.

Run this read-only IAM command in Non-Prod (`205785239932`):

```bash
aws iam get-policy-version \
  --policy-arn arn:aws:iam::205785239932:policy/3032LambdaExecutionBoundary \
  --version-id $(aws iam get-policy \
    --policy-arn arn:aws:iam::205785239932:policy/3032LambdaExecutionBoundary \
    --query 'Policy.DefaultVersionId' --output text) \
  --query 'PolicyVersion.Document.Statement[?contains(to_string(Action), `ses:SendEmail`)]'
```

* **If the output shows a statement with `"ses:SendEmail"`:** Your `3032LambdaExecutionBoundary` already permits direct SES calls! Proceed to Step 3.
* **If the output is empty (`[]`):** Add `- email` under `cloud_platform_management.services` in `enroller/3032.yaml` (in `NBC-Community/enroller-manifests`) so `ses:SendEmail` is rendered into `3032LambdaExecutionBoundary`.

---

### Step 3: Test Direct Cross-Account `ses:SendEmail` with `SourceArn`
When an SES verified domain (`cloudbnc.ca` in non-prod, `bnc.ca` in prod) or email address (`sa-3032-support-dev-aem@cloudbnc.ca`) lives in Central Account `<6400_CENTRAL_ACCOUNT_ID>`, cross-account IAM roles send emails by passing **`SourceArn`** (and optionally **`ReturnPathArn`**).

Test either via AWS CLI (assumed into a role in `205785239932` that has `ses:SendEmail`) or in `ses-email-sender` (dev):

#### Option A — AWS CLI Test Command:
```bash
# Test 1: Using domain-level identity ARN (most common in enterprise setups)
aws ses send-email \
  --region ca-central-1 \
  --from "sa-3032-support-dev-aem@cloudbnc.ca" \
  --source-arn "arn:aws:ses:ca-central-1:<6400_CENTRAL_ACCOUNT_ID>:identity/cloudbnc.ca" \
  --destination "ToAddresses=<your-email>@bnc.ca" \
  --message "Subject={Data=SES Direct IAM Role Test,Charset=UTF-8},Body={Text={Data=Testing direct cross-account SES without Vault,Charset=UTF-8}}"

# Test 2: Using email-level identity ARN (if policy is attached to the specific address instead of domain)
aws ses send-email \
  --region ca-central-1 \
  --from "sa-3032-support-dev-aem@cloudbnc.ca" \
  --source-arn "arn:aws:ses:ca-central-1:<6400_CENTRAL_ACCOUNT_ID>:identity/sa-3032-support-dev-aem@cloudbnc.ca" \
  --destination "ToAddresses=<your-email>@bnc.ca" \
  --message "Subject={Data=SES Direct IAM Role Test,Charset=UTF-8},Body={Text={Data=Testing direct cross-account SES without Vault,Charset=UTF-8}}"
```

#### Option B — Python `boto3` Snippet (Inside `ses_sender.py` when `SES_AUTH_MODE == "IAM_ROLE"`):
```python
import boto3
import os

ses_client = boto3.client("ses", region_name=os.environ["AWS_REGION"])

response = ses_client.send_email(
    Source=os.environ["SES_SENDER_EMAIL"],          # e.g. "sa-3032-support-dev-aem@cloudbnc.ca"
    SourceArn=os.environ["SES_SOURCE_ARN"],         # e.g. "arn:aws:ses:ca-central-1:<6400_ACCT>:identity/cloudbnc.ca"
    ReturnPathArn=os.environ["SES_SOURCE_ARN"],
    Destination={"ToAddresses": [recipient]},
    Message={
        "Subject": {"Data": subject, "Charset": "UTF-8"},
        "Body": {"Text": {"Data": body, "Charset": "UTF-8"}},
    },
)
```

---

## Interpreting the Result

1. **Result A — `200 OK` (`{"MessageId": "..."}`):**
   * Central SES (`6400`) **already has** a Sending Authorization Policy trusting your AWS account (`205785239932` / `624221753672`)!
   * You can immediately switch `ses-email-sender` to `SES_AUTH_MODE = "IAM_ROLE"`, grant `ses:SendEmail` on `arn:aws:ses:*:<6400_CENTRAL_ACCOUNT_ID>:identity/*` in `role.tf`, and set `enable_vault_integration = false`!

2. **Result B — `AccessDenied` (`User arn:aws:sts::205785239932:assumed-role/... is not authorized to perform ses:SendEmail on resource arn:aws:ses:ca-central-1:<6400_ACCT>:identity/...`):**
   * This means Central SES (`6400`) currently only authorizes their internal IAM user (`iam-3032-dev-3032-mail-dv`) and has not yet added account `205785239932` / `624221753672` to their SES Identity Policy.
   * **Action:** Keep `SES_AUTH_MODE = "VAULT_IAM_KEYS"` active for now, and send a quick request to the `6400` team to add principals `"205785239932"` (non-prod) and `"624221753672"` (prod) to their SES Identity Sending Authorization Policy for `cloudbnc.ca` / `bnc.ca`. Once they add it, flip `SES_AUTH_MODE = "IAM_ROLE"`.
