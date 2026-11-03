# 02 — Certificates & mTLS Deployment Runbook (`AppID 3032`)

> **Scope:** Complete PKI lifecycle, ACM certificate deployment, S3 Truststore versioning, test client certificate generation, and merged CA bundle creation for Application `3032`.

---

## 1. NBC PKI Hierarchy & Certificate Layout

National Bank of Canada enforces an enterprise 3-tier internal PKI hierarchy:

```text
[Root CA]          BNC_NBC_ROOT_CA_G2.crt        (Installed in S3 truststore.pem & CloudGuard)
       │
[Intermediate CA]  BNC_NBC_SSL_CA_G2.crt
       │
[Issuing TLS CA]   BNC_NBC_TLS_CA1_RSA_G2.crt    (Signs server & client certificates)
       │
       ├──> Server Cert: apis*.3032.{npr,prd}.aws.bngf.local (Imported into ACM)
       └──> Client Cert: akamai.3032.nbc.ca (Installed on Akamai Edge / Test Harness)
```

### Directory Structure in Repository
```text
terraform/modules/api/certs/
├── ca-chain/
│   ├── BNC_NBC_ROOT_CA_G2.crt        # Enterprise Root CA (goes into S3 truststore.pem)
│   ├── BNC_NBC_SSL_CA_G2.crt         # Enterprise Intermediate CA
│   └── BNC_NBC_TLS_CA1_RSA_G2.crt    # Issuing TLS CA
├── server/
│   ├── apis-development.3032.npr.aws.bngf.local.crt
│   ├── apis-development.3032.npr.aws.bngf.local.key
│   ├── apis-staging.3032.npr.aws.bngf.local.crt
│   ├── apis-staging.3032.npr.aws.bngf.local.key
│   ├── apis.3032.prd.aws.bngf.local.crt
│   └── apis.3032.prd.aws.bngf.local.key
└── test-client/
    ├── test-client.crt               # Client certificate for testing mTLS
    └── test-client.key
```

---

## 2. Server Certificate Deployment in ACM (Landing Zone 2 Module)

ACM server certificates are provisioned and managed using the standard NBC Landing Zone 2 module `terraform-aws-acm-certificate-automation` (`v4.3.1`):

```hcl
module "acm_certificate" {
  source  = "tfe.bngf.local/bnc-prod/acm-certificate-automation/aws"
  version = "4.3.1"

  domain_name               = "apis-${var.stage}.3032.${local.env_short}.aws.bngf.local"
  subject_alternative_names = ["informational-${var.stage}.apis.nbc.ca"]
  ca_bundle_name            = "BNC_NBC_TLS_CA1_RSA_G2"
  key_algorithm             = "RSA_2048"

  tags = var.tags
}
```

The output `module.acm_certificate.certificate_arn` is directly passed to the API Gateway Custom Domain module. Manual certificate generation or import is not required.

---

## 3. Step-by-Step S3 mTLS Truststore Deployment & Version Pinning

AWS API Gateway HTTP API v2 requires that the CA bundle containing the trusted client certificate authorities be stored in an Amazon S3 bucket with **object versioning enabled**.

### Step 3.1: Provision the S3 Truststore Bucket via Terraform
```hcl
resource "aws_s3_bucket" "mtls_truststore" {
  bucket = "digitalcontent-${var.stage}-3032-mtls-truststore"
  tags   = var.tags
}

resource "aws_s3_bucket_versioning" "mtls_truststore" {
  bucket = aws_s3_bucket.mtls_truststore.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "mtls_truststore" {
  bucket = aws_s3_bucket.mtls_truststore.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "mtls_truststore" {
  bucket                  = aws_s3_bucket.mtls_truststore.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
```

### Step 3.2: Upload `truststore.pem` and Capture Version ID
The truststore file must contain the root and intermediate certificates that signed the client certificates (Akamai / test harness).

```bash
# 1. Create the truststore bundle
cat terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt \
    terraform/modules/api/certs/ca-chain/BNC_NBC_SSL_CA_G2.crt \
    terraform/modules/api/certs/ca-chain/BNC_NBC_TLS_CA1_RSA_G2.crt > truststore.pem

# 2. Upload to S3
UPLOAD_RESULT=$(aws s3api put-object \
  --bucket digitalcontent-${STAGE}-3032-mtls-truststore \
  --key truststore.pem \
  --body truststore.pem)

# 3. Extract the VersionId
VERSION_ID=$(echo $UPLOAD_RESULT | jq -r .VersionId)
echo "Truststore Version ID: $VERSION_ID"
```

In Terraform, this upload is managed natively via `aws_s3_object`:
```hcl
resource "aws_s3_object" "truststore" {
  bucket = aws_s3_bucket.mtls_truststore.id
  key    = "truststore.pem"
  source = "${path.module}/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt"
  etag   = filemd5("${path.module}/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt")
}

# The version_id is automatically referenced:
# aws_s3_object.truststore.version_id
```

---

## 4. Client Certificate Verification (Pre-Existing Enterprise PKI Certificates)

AppID `3032` uses existing, pre-provisioned enterprise client certificates issued by NBC Internal PKI (installed on Akamai Edge and available for test runners):
- **Client Certificate:** `client.crt` (or `akamai-client.crt`)
- **Client Key:** `client.key` (or `akamai-client.key`)

No self-signed test certificates need to be created. To verify an existing certificate against the truststore before testing:

```bash
# 1. Verify that the client certificate chains up to the truststore root
openssl verify -CAfile truststore.pem client.crt
# Expected output: client.crt: OK

# 2. Inspect certificate subject, issuer, and validity window
openssl x509 -in client.crt -text -noout | grep -E "Issuer:|Subject:|Not Before|Not After"

# 3. Verify private key matches the certificate
CERT_MOD=$(openssl x509 -noout -modulus -in client.crt | openssl md5)
KEY_MOD=$(openssl rsa -noout -modulus -in client.key | openssl md5)
if [ "$CERT_MOD" = "$KEY_MOD" ]; then
    echo "✓ Client certificate and private key match perfectly"
else
    echo "✗ ERROR: Key mismatch!"
fi
```

---

## 5. Merged CA Bundle for Egress (`combined-ca-bundle.pem`)

Because the Lambda functions connect both to **AWS VPC Endpoints** (which present Amazon Trust Services public roots) and through **Checkpoint / CloudGuard** (which re-signs external HTTPS calls with `bnc-root-ca-g2`), every Lambda build packages a concatenated bundle:

```bash
python3 -c "import certifi; print(certifi.where())" > certifi_path.txt
cat $(cat certifi_path.txt) terraform/modules/api/certs/ca-chain/BNC_NBC_ROOT_CA_G2.crt > src/certs/combined-ca-bundle.pem
```

Set in Lambda environment variables:
- `SSL_CERT_FILE = "/var/task/certs/combined-ca-bundle.pem"`
- `AWS_CA_BUNDLE = "/var/task/certs/combined-ca-bundle.pem"`

---

## 6. Certificate Expiration Alerting (EventBridge $\rightarrow$ Datadog)

To prevent production outages from expired ACM certificates, deploy an Amazon EventBridge rule that alerts 45, 30, and 14 days before expiration:

```hcl
resource "aws_cloudwatch_event_rule" "acm_expiry_warning" {
  name        = "digitalcontent-${var.stage}-acm-cert-expiry"
  description = "Alerts before ACM certificate expiration for AppID 3032"

  event_pattern = jsonencode({
    source      = ["aws.acm"],
    detail_type = ["ACM Certificate Approaching Expiration"],
    resources   = [var.acm_certificate_arn]
  })
}
```
*(Routed to SNS and ingested by Datadog to notify `SUPPORT-AEM`).*
