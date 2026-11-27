# SQS Stream Dead-Letter Queue (`stream-dlq`) -- Agent Implementation Specification (`AppID 3032`)

> **Target Repository:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`
> **Workspace Mode Note:** Reference blueprint and implementation specification only. Do NOT run deploy commands from the brainstorming workspace.
> **Scope:** Terraform module placement (`02-storage` vs `03-compute`), SQS queue hardening blueprint, `DDBStreamBatchInfo` failure payload model vs 30-day DynamoDB durability, DR topology, CloudWatch/Datadog alerting, and operational replay procedures.

---

## 1. Purpose & Module Placement Decision

`stream-dlq` (`digitalcontent-3032-sqs-{npr,prd}-stream-dlq`) is the safety net for **`stream-processor`**'s DynamoDB Event Source Mapping (`OnFailure` destination). When a submission batch exhausts its 3 ESM retries or 1-hour max record age (`maximum_record_age_in_seconds = 3600`), Lambda stops retrying that record so the stream shard never blocks healthy traffic, and writes a structured failure notice to `stream-dlq`.

### 1.1 Recommended Terraform Module Placement: **`terraform/02-storage/sqs_dlq.tf`**

Put `stream-dlq` in **`terraform/02-storage/`** and keep the Event Source Mapping (`aws_lambda_event_source_mapping`) in **`terraform/03-compute/`**:

```text
01-foundation  (KMS Multi-Region Keys, VPC lookups)
      |
      v
02-storage     (DynamoDB form-submits [specs/dynamodb-submits-table-spec.md],
                oauth-token-cache, S3 submits-archive, SQS stream-dlq + ARN)
      |
      v
03-compute     (submits-handler, stream-processor + IAM permissions + ESM)
      |
      v
04-api         (API Gateway HTTP API v2)
```

**Why `02-storage` is optimal (clean 4-layer DAG, zero circular dependencies):**
1. **Strict unidirectional dependencies:** `03-compute` reads `submits_stream_arn` and `stream_dlq_arn` from `02-storage` in a single pass. No circular dependency.
2. **Safe Compute Redeployments:** Refactoring or replacing `stream-processor` in `03-compute` never destroys unprocessed failure notices sitting in `stream-dlq`.
3. **Storage & Messaging Parity:** `02-storage` already owns all regional KMS-encrypted persistence and messaging primitives (`form-submits`, `oauth-token-cache`, `s3-submits-archive`, `stream-dlq`).
4. **Minimal Module Count:** Zero need to create a separate SQS/messaging layer.

---

## 2. Terraform Reference Blueprint (`terraform/02-storage/sqs_dlq.tf`)

Based on AWS Messaging & Serverless production defaults ([Amazon SQS Security Best Practices](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-security-best-practices.html)):
- **Customer-managed SSE-KMS** (`kms_master_key_id = var.kms_key_arn`, `kms_data_key_reuse_period_seconds = 300`).
- **Long polling** (`receive_wait_time_seconds = 20`) instead of short-poll `0` default.
- **14-day retention** (`message_retention_seconds = 1209600`) for incident triage.
- **Visibility timeout** (`visibility_timeout_seconds = 360`, >= `6x` of a 60s consumer/replay Lambda timeout).
- **TLS-only queue policy** with `aws:SourceAccount` guardrail.

```hcl
resource "aws_sqs_queue" "stream_dlq" {
  name                              = "digitalcontent-3032-sqs-${var.env_prefix}-stream-dlq"
  message_retention_seconds         = 1209600 # 14 days
  visibility_timeout_seconds        = 360     # >= 6x max consumer timeout (60s)
  receive_wait_time_seconds         = 20      # Long polling
  kms_master_key_id                 = var.kms_key_arn
  kms_data_key_reuse_period_seconds = 300

  tags = merge(local.common_tags, {
    Name    = "digitalcontent-3032-sqs-${var.env_prefix}-stream-dlq"
    Purpose = "DynamoDB-Stream-ESM-OnFailure-DLQ"
  })
}

resource "aws_sqs_queue_policy" "stream_dlq" {
  queue_url = aws_sqs_queue.stream_dlq.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "sqs:*"
        Resource  = aws_sqs_queue.stream_dlq.arn
        Condition = {
          Bool = {
            "aws:SecureTransport" = "false"
          }
        }
      },
      {
        Sid    = "AllowAccountLambdaRoleSendMessage"
        Effect = "Allow"
        Principal = {
          AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"
        }
        Action   = "sqs:SendMessage"
        Resource = aws_sqs_queue.stream_dlq.arn
        Condition = {
          # Use aws:PrincipalAccount (NOT aws:SourceAccount, which is omitted for IAM roles)
          StringEquals = {
            "aws:PrincipalAccount" = data.aws_caller_identity.current.account_id
          }
          ArnLike = {
            "aws:PrincipalArn" = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/Custom-*-stream-proc"
          }
        }
      }
    ]
  })
}

output "stream_dlq_arn" {
  description = "ARN of the DynamoDB Stream ESM failure queue for 03-compute consumption"
  value       = aws_sqs_queue.stream_dlq.arn
}

output "stream_dlq_url" {
  description = "URL of the DynamoDB Stream ESM failure queue"
  value       = aws_sqs_queue.stream_dlq.url
}

output "stream_dlq_name" {
  description = "Name of the DynamoDB Stream ESM failure queue"
  value       = aws_sqs_queue.stream_dlq.name
}
```

> **Note on Permissions:** For a DynamoDB Stream ESM `OnFailure` SQS destination, AWS uses the **Lambda function's execution role** (`Custom-${prefix}-stream-proc`), NOT an SQS service principal. Grant `sqs:SendMessage` on `stream_dlq_arn` plus KMS `kms:GenerateDataKey` / `kms:Decrypt` inside `03-compute` (`specs/stream-processor-and-esm-spec.md`).

---

## 3. Exact `OnFailure` Message Contract & 24h vs 30d Durability Model

### 3.1 What AWS Sends to `stream-dlq` (`DDBStreamBatchInfo`)
Verified against [AWS Lambda DynamoDB Errors Documentation](https://docs.aws.amazon.com/lambda/latest/dg/services-dynamodb-errors.html), SQS `OnFailure` destinations receive batch pointer metadata (NOT the submission JSON body):

```json
{
  "requestContext": {
    "requestId": "316aa6d0-8154-4a0e-9af7-85d5f4a6bc81",
    "functionArn": "arn:aws:lambda:ca-central-1:624221753672:function:digitalcontent-3032-lmb-prd-stream-processor",
    "condition": "RetryAttemptsExhausted",
    "approximateInvokeCount": 4
  },
  "responseContext": {
    "statusCode": 200,
    "executedVersion": "$LATEST",
    "functionError": "Unhandled"
  },
  "version": "1.0",
  "timestamp": "2026-11-27T15:10:02.717Z",
  "DDBStreamBatchInfo": {
    "shardId": "shardId-00000001732710000000-864758bb",
    "startSequenceNumber": "800000000003126276362",
    "endSequenceNumber": "800000000003126276362",
    "approximateArrivalOfFirstRecord": "2026-11-27T15:08:19Z",
    "approximateArrivalOfLastRecord": "2026-11-27T15:08:19Z",
    "batchSize": 1,
    "streamArn": "arn:aws:dynamodb:ca-central-1:624221753672:table/digitalcontent-production-3032-storage-submits/stream/2026-11-27T00:00:00.000"
  }
}
```

### 3.2 Why SQS Metadata + DynamoDB 30-Day Table Beats Extra S3 `OnFailure` Buckets
1. **Zero PII in SQS:** `stream-dlq` stores only shard/sequence coordinates and stream ARN. No Québec Law 25 customer PII ever sits in unmasked queue messages.
2. **24h vs 30d Recovery Guarantee:** DynamoDB Streams retain records for **24 hours**, after which `shardId` + `SequenceNumber` lookups expire. However, `stream-processor` **keeps `payload` intact in the `form-submits` DynamoDB table whenever any service fails retryably** (`status = "PARTIAL_RETRYING"`). Thus, full recovery works for **30 days** (`ttl`) directly from the table without creating or securing a second S3 DLQ payload bucket.

---

## 4. Disaster Recovery Strategy for `stream-dlq`

- Deploy `digitalcontent-3032-sqs-{env}-stream-dlq` **independently in both `ca-central-1` (Primary) and `eu-west-1` (DR)**.
- **Never replicate SQS DLQ messages cross-region:** `shardId`, `startSequenceNumber`, and `streamArn` are strictly region-local stream cursors; an EU queue consumer cannot read a CA shard ID.
- Meanwhile, the underlying failed submission items in **`form-submits` Global Table** DO replicate bidirectionally (`ca-central-1` <-> `eu-west-1`) in `< 1s`, so EU can reconcile stranded `PENDING`/`PARTIAL_RETRYING` records even if Canada's regional SQS DLQ is unreachable during an outage.

---

## 5. Alerting, Cost Dimensions & Operational Replay Runbook

### 5.1 CloudWatch Alarms (`02-storage` or Observability Stack)

| Alarm | Metric & Threshold | Evaluation | `treat_missing_data` | Severity |
|---|---|---|---|---|
| `stream-dlq-not-empty` | `AWS/SQS ApproximateNumberOfMessagesVisible > 0` (Sum/Max, 60s) | `1 of 1` period | `notBreaching` | **P2 Incident** |
| `stream-dlq-aging-messages` | `AWS/SQS ApproximateAgeOfOldestMessage > 900` (15 min) | `1 of 1` period | `notBreaching` | **P1/P2 Escalation** |

### 5.2 Operator Replay Procedures

#### Procedure A: Quick Triage (< 24 Hours via `DDBStreamBatchInfo`)
Use when an alert fires right after an incident to extract the exact `submission_id`:
```bash
# 1. Read DDBStreamBatchInfo from stream-dlq
aws sqs receive-message \
  --queue-url "<STREAM_DLQ_URL>" \
  --attribute-names All \
  --max-number-of-messages 5

# 2. Fetch original stream record while < 24h stream window is open
ITERATOR=$(aws dynamodbstreams get-shard-iterator \
  --stream-arn "<STREAM_ARN>" \
  --shard-id "<SHARD_ID>" \
  --shard-iterator-type AT_SEQUENCE_NUMBER \
  --sequence-number "<START_SEQUENCE_NUMBER>" \
  --query ShardIterator --output text)

aws dynamodbstreams get-records --shard-iterator "$ITERATOR" --limit 2
```

#### Procedure B: Zero-Duplicate Replay (Anytime Within 30-Day TTL, Recommended)
Once the downstream outage (e.g., CCM API maintenance) resolves, replay affected `PARTIAL_RETRYING` items cleanly via DynamoDB Stream Filter Pattern 2 (`DR_RETRY`):
1. Query or identify affected `submission_id` values in `form-submits` (`status = "PARTIAL_RETRYING"`).
2. Update the item to set `status = "DR_RETRY"` and `execution_region = "<CURRENT_AWS_REGION>"`:
   ```bash
   aws dynamodb update-item \
     --table-name "digitalcontent-<STAGE>-3032-storage-submits" \
     --key '{"submission_id": {"S": "<SUBMISSION_ID>"}}' \
     --update-expression "SET #st = :retry, #er = :reg" \
     --expression-attribute-names '{"#st": "status", "#er": "execution_region"}' \
     --expression-attribute-values '{":retry": {"S": "DR_RETRY"}, ":reg": {"S": "<CURRENT_AWS_REGION>"}}'
   ```
3. `$0` ESM Filter Pattern 2 immediately triggers `stream-processor` $\rightarrow$ `ConsistentRead` skips `s3_storage` and `ses` (already `"SENT"`) and **dispatches only the previously failed service (e.g. `ccm`)**.
4. Delete the triaged notification message from `stream-dlq`.

### 5.3 Cost Dimensions ([Amazon SQS Pricing](https://aws.amazon.com/sqs/pricing/))
- Standard queue requests (`SendMessage` only on exhausted errors; zero polling when empty or triaged manually) and CloudWatch/KMS calls via `kms_data_key_reuse_period_seconds = 300`. Normal peacetime cost is effectively `$0.00/mo`.

---

## 6. Implementation Checklist
- [ ] Add `terraform/02-storage/sqs_dlq.tf` with SSE-KMS, `receive_wait_time_seconds = 20`, TLS-only policy, and outputs (`stream_dlq_arn`, `stream_dlq_url`).
- [ ] Wire `stream_dlq_arn` into `terraform/03-compute/esm.tf` (`destination_config.on_failure`) and grant `sqs:SendMessage` + KMS to `stream-processor`.
- [ ] Configure P2 CloudWatch / Datadog alarm on `ApproximateNumberOfMessagesVisible > 0` (`treat_missing_data = "notBreaching"`).
- [ ] Verify end-to-end DLQ routing in `dev` by temporarily forcing `TRANSIENT_ERROR` in a downstream adapter and confirming 3 ESM retries + 1 message in `stream-dlq`.
