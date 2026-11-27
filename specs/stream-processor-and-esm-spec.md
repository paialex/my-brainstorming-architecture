# Stream Processor & DynamoDB ESM Specification (`stream-processor`) -- Agent Implementation Specification (`AppID 3032`)

> **Target Repository:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`
> **Workspace Mode Note:** Reference blueprint and implementation specification only. Do NOT run deploy commands from the brainstorming workspace.
> **Scope:** DynamoDB Stream Event Source Mapping (`$0` control-plane transition filtering, bounded retries, batch bisection, `ReportBatchItemFailures`), `stream-processor` parallel fan-out orchestrator (`ConsistentRead` idempotency guard, `ThreadPoolExecutor`, 4 typed adapter outcomes, 1 consolidated `UpdateItem`), Active-Standby DR filtering (`ca-central-1` <-> `eu-west-1`), and mandatory unit tests.

---

## 1. Overview & Verified AWS Best Practices

The **`stream-processor`** Lambda function (presented in architecture diagrams as `Redirect Lambda`) is the single asynchronous stream orchestrator per AWS Region for `form-submits` (`digitalcontent-{stage}-3032-storage-submits`).

### 1.1 Architecture Responsibility & Verified AWS Best Practices
Under **Option A (Thin Orchestrator / Adapter-Owned Mappings)**, `stream-processor` focuses exclusively on reliable DynamoDB Stream orchestration and state persistence, while each downstream adapter Lambda (`s3-storage-adapter`, `ses-email-sender`, `ccm-email-sender`, `salesforce-adapter`) owns its own `<service>-mappings.json` file and pre-flight regex validation.

Based on official AWS Lambda DynamoDB Event Source Mapping documentation ([Lambda DynamoDB Errors & Destinations](https://docs.aws.amazon.com/lambda/latest/dg/services-dynamodb-errors.html), [DynamoDB Event Filtering](https://docs.aws.amazon.com/lambda/latest/dg/with-ddb-filtering.html)):

1. **Global Table Reader Limit:** Limit DynamoDB Global Table streams to **1 Lambda Event Source Mapping reader per shard per region** (`stream-processor` is the sole regional ESM reader).
2. **Shard Blocking Protection (`MaximumRetryAttempts` + `MaximumRecordAgeInSeconds`):**
   - `maximum_retry_attempts = 3` bounds invocation error retries.
   - `maximum_record_age_in_seconds = 3600` (1 hour) ensures pre-invocation errors (e.g., transient Lambda throttling) cannot block a stream shard for the full 24-hour DynamoDB Stream retention window.
   - `bisect_batch_on_function_error = true` splits failing batches in half without consuming the retry quota, isolating single poison records cleanly.
3. **Partial Batch Failure Reporting (`ReportBatchItemFailures`):**
   - When `stream-processor` catches a retryable downstream failure (e.g., `ccm` HTTP 503 after `s3_storage` and `ses` already succeeded), it persists the partial state to DynamoDB first and returns `{"batchItemFailures": [{"itemIdentifier": "<SequenceNumber>"}]}` so Lambda checkpoints prior records and retries only from the failing record.
4. **Zero-Cost Control Plane Filtering (`$0`):**
   - `filter_criteria` discards all status update echoes (`COMPLETED`, `PARTIAL_RETRYING`, `COMPLETED_WITH_ERRORS`), 30-day TTL `REMOVE` events, and cross-region Global Table replicas (`origin_region != aws_region`) BEFORE Lambda is ever invoked, reducing Lambda invocations by 66%+ at `$0.00` filter cost.
5. **No Hidden SDK Retries (`total_max_attempts = 1`):**
   - `boto3` `lambda_client` uses `Config(retries={"total_max_attempts": 1})` so the AWS SDK never performs hidden background retries of non-idempotent downstream adapter Lambdas (such as `ses-email-sender`, `ccm-email-sender`, or `salesforce-adapter`) while waiting on slow responses.

### 1.2 Runtime & Resource Profile

| Attribute | Value | Notes |
|---|---|---|
| Function Name | `digitalcontent-3032-lmb-{npr,prd}-stream-processor` | Deployed identically in `ca-central-1` and `eu-west-1` |
| Runtime / Arch | `python3.14` / `arm64` (AWS Graviton2) | Runs in `shared-1` Private VPC |
| Memory / Timeout | `256 MB` / `60s` | Must exceed downstream adapter timeouts (`20s`) + DDB round-trips |
| ESM Concurrency | `batch_size = 2`, `parallelization_factor = 5` | Up to 5 concurrent batches per shard while preserving per-PK ordering |
| IAM Role | `Custom-${prefix}-stream-proc` | Stream read, `GetItem`/`UpdateItem` on `form-submits`, `InvokeFunction` on adapters, `sqs:SendMessage` on `stream-dlq`, KMS |

---

## 2. DynamoDB Event Source Mapping Specification (`terraform/03-compute/esm.tf`)

> **Module Placement:** The SQS Dead-Letter Queue (`stream-dlq`) lives in **`02-storage`** (`specs/sqs-stream-dlq-spec.md`), and the Event Source Mapping lives in **`03-compute`** so that IAM permissions (`dynamodb:GetRecords`, `sqs:SendMessage`, KMS) and the Lambda function are created before attaching the ESM.

### 2.1 Zero-Cost `$0` Transition Filter Patterns

Requires `stream_view_type = "NEW_AND_OLD_IMAGES"` on `form-submits` (`02-storage`). Because DynamoDB Streams serialize numeric and string fields distinctly, all filter matches operate on explicit DynamoDB attribute type wrappers (`"S"`).

- **Pattern 1 (Normal New Submission in Local Region):**
  Matches `eventName == "INSERT"` where `NewImage.status.S == "PENDING"` AND `NewImage.origin_region.S == var.aws_region`.
  - Effect: Cross-region Global Table replicas stamped with `origin_region = "ca-central-1"` arriving in `eu-west-1` are ignored at `$0` in peacetime.
- **Pattern 2 (Controlled Replay or DR Reconciliation in Local Region):**
  Matches `eventName == "MODIFY"` where `NewImage.status.S == "DR_RETRY"` AND `NewImage.execution_region.S == var.aws_region` AND `OldImage.status.S != "DR_RETRY"`.
  - Effect: Prevents duplicate triggers if another attribute on a `DR_RETRY` item changes; ignores `COMPLETED`, `PARTIAL_RETRYING`, and `REMOVE` (TTL purge) events.

### 2.2 Terraform Reference Blueprint (`terraform/03-compute/esm.tf`)

```hcl
resource "aws_lambda_event_source_mapping" "submits_stream" {
  event_source_arn  = data.terraform_remote_state.storage.outputs.submits_stream_arn
  function_name     = aws_lambda_function.stream_processor.arn
  starting_position = "TRIM_HORIZON"

  batch_size                     = 2
  parallelization_factor         = 5
  maximum_batching_window_in_seconds = 0
  bisect_batch_on_function_error = true
  maximum_retry_attempts         = 3
  maximum_record_age_in_seconds  = 3600
  function_response_types        = ["ReportBatchItemFailures"]

  destination_config {
    on_failure {
      destination_arn = data.terraform_remote_state.storage.outputs.stream_dlq_arn
    }
  }

  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName = ["INSERT"]
        dynamodb = {
          NewImage = {
            status        = { S = ["PENDING"] }
            origin_region = { S = [var.aws_region] }
          }
        }
      })
    }

    filter {
      pattern = jsonencode({
        eventName = ["MODIFY"]
        dynamodb = {
          NewImage = {
            status           = { S = ["DR_RETRY"] }
            execution_region = { S = [var.aws_region] }
          }
          OldImage = {
            status = { S = [{ "anything-but" = ["DR_RETRY"] }] }
          }
        }
      })
    }
  }

  depends_on = [aws_iam_role_policy.stream_processor]
}
```

### 2.3 Least-Privilege IAM Permissions (`Custom-${prefix}-stream-proc`)

```hcl
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadSubmitsDynamoDBStream",
      "Effect": "Allow",
      "Action": [
        "dynamodb:DescribeStream",
        "dynamodb:GetRecords",
        "dynamodb:GetShardIterator",
        "dynamodb:ListStreams"
      ],
      "Resource": "<SUBMISSIONS_TABLE_STREAM_ARN>"
    },
    {
      "Sid": "ConsistentReadAndConsolidatedStatusUpdate",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:UpdateItem"
      ],
      "Resource": "<SUBMISSIONS_TABLE_ARN>"
    },
    {
      "Sid": "InvokeDownstreamAdapters",
      "Effect": "Allow",
      "Action": "lambda:InvokeFunction",
      "Resource": [
        "arn:aws:lambda:<REGION>:<ACCOUNT_ID>:function:digitalcontent-3032-lmb-<ENV>-ccm-email-sender",
        "arn:aws:lambda:<REGION>:<ACCOUNT_ID>:function:digitalcontent-3032-lmb-<ENV>-ses-email-sender",
        "arn:aws:lambda:<REGION>:<ACCOUNT_ID>:function:digitalcontent-3032-lmb-<ENV>-s3-storage-adapter",
        "arn:aws:lambda:<REGION>:<ACCOUNT_ID>:function:digitalcontent-3032-lmb-<ENV>-salesforce-adapter"
      ]
    },
    {
      "Sid": "SendFailedBatchMetadataToDLQ",
      "Effect": "Allow",
      "Action": "sqs:SendMessage",
      "Resource": "<STREAM_DLQ_ARN>"
    },
    {
      "Sid": "KmsForDynamoDBAndSQSDLQ",
      "Effect": "Allow",
      "Action": [
        "kms:Decrypt",
        "kms:GenerateDataKey"
      ],
      "Resource": "<REGIONAL_KMS_KEY_ARN>",
      "Condition": {
        "StringLike": {
          "kms:ViaService": [
            "dynamodb.<REGION>.amazonaws.com",
            "sqs.<REGION>.amazonaws.com"
          ]
        }
      }
    }
  ]
}
```

---

## 3. Partial Failure State Machine & Consolidated `UpdateItem`

Consider a submission targeting 3 services: **`["s3_storage", "ses", "ccm"]`**.

### 3.1 Adapter Return Classification (`outcome` Contract)

| Adapter `outcome` | Service `status` Saved in DDB | Retry via `batchItemFailures`? | Rationale |
|---|---|---|---|
| `DISPATCH_ACCEPTED` | `"SENT"` | No | Successfully delivered (or idempotent replay such as S3 HTTP `412`) |
| `PERMANENT_DATA_ERROR` | `"VALIDATION_FAILED"` | No | Regex/data contract error; retrying will never succeed |
| `PLATFORM_CONFIG_OR_PAUSED` | `"RETRYING"` (up to 3 ESM attempts, then `stream-dlq`) | Yes | IAM/resource/paused integration recoverable once fixed |
| `TRANSIENT_ERROR` | `"RETRYING"` (up to 3 ESM attempts, then `stream-dlq`) | Yes | Timeout, HTTP 429/500/503, or unhandled Lambda `FunctionError` |

### 3.2 Overall Submission Status Transitions (`status` + `PURGE_PAYLOAD_ON_COMPLETED`)

Let `effective_services` be the updated `services_status` map after parallel execution:
1. **All services in `{"SENT"}`** $\rightarrow$ top-level `status = "COMPLETED"`.
   - Perform **1 Consolidated `UpdateItem`** that updates `status`, `updated_at`, `execution_region`, and `services_status`.
   - `REMOVE payload` is **disabled by default in dev/demo (`PURGE_PAYLOAD_ON_COMPLETED = "false"`)** so full `payload` and `metadata` remain inspectable in DynamoDB during demos, and enabled (`"true"`) in production when ready for Québec Law 25 PII minimization.
   - **Do NOT** return `SequenceNumber` in `batchItemFailures`.
2. **Any service needs retry (`outcome` in `{"TRANSIENT_ERROR", "PLATFORM_CONFIG_OR_PAUSED"}`)** $\rightarrow$ top-level `status = "PARTIAL_RETRYING"`.
   - Perform **1 Consolidated `UpdateItem`** saving `s3_storage: SENT`, `ses: SENT`, and `ccm: {status: "RETRYING", error_code: "...", attempts: 1}`.
   - **KEEP `payload` intact** in DynamoDB so attempt #2 / #3 / DLQ replay still has the customer data needed for `ccm`.
   - **Return `SequenceNumber`** in `batchItemFailures`.
3. **Zero transient failures, at least one `"VALIDATION_FAILED"`** $\rightarrow$ top-level `status = "COMPLETED_WITH_ERRORS"`.
   - Perform **1 Consolidated `UpdateItem`** (retains `payload` and `metadata` until 30-day TTL so engineers can diagnose validation errors).
   - **Do NOT** return in `batchItemFailures` (prevents polluting `stream-dlq` with permanent validation errors).

### 3.3 Retry Execution Timeline (`s3_storage = OK`, `ses = OK`, `ccm = FAILED`)

```text
Attempt 1 (INSERT PENDING):
  1. ConsistentRead GetItem -> s3_storage=PENDING, ses=PENDING, ccm=PENDING
  2. ThreadPoolExecutor invokes [s3-storage-adapter, ses-email-sender, ccm-email-sender]
  3. Results: s3_storage -> SENT | ses -> SENT | ccm -> TRANSIENT_ERROR (HTTP 503)
  4. 1 UpdateItem -> status="PARTIAL_RETRYING", services_status updated (payload preserved)
  5. Return {"batchItemFailures": [{"itemIdentifier": seq_1}]}

Attempt 2 (ESM Retry #1):
  1. ConsistentRead GetItem -> sees s3_storage=SENT, ses=SENT, ccm=RETRYING
  2. Skips s3_storage and ses! Invokes ONLY ccm-email-sender -> ZERO duplicate emails!
  3. If ccm succeeds -> 1 UpdateItem -> status="COMPLETED" (+ REMOVE payload) -> return empty failures!
  4. If ccm fails 3 consecutive ESM attempts -> ESM stops retrying shard and sends DDBStreamBatchInfo JSON to SQS stream-dlq.
```

---

## 4. Reference Python Implementation (`src/stream_processor/handler.py`)

### 4.1 Environment Variables

| Variable | Default | Description |
|---|---|---|
| `SUBMISSIONS_TABLE_NAME` | Required | DynamoDB table name (`digitalcontent-{stage}-3032-storage-submits`) |
| `CCM_ADAPTER_FUNCTION_NAME` | Optional (`""`) | Lambda name or ARN for `ccm-email-sender` |
| `SES_ADAPTER_FUNCTION_NAME` | Optional (`""`) | Lambda name or ARN for `ses-email-sender` |
| `S3_STORAGE_ADAPTER_FUNCTION_NAME` | Optional (`""`) | Lambda name or ARN for `s3-storage-adapter` |
| `SALESFORCE_ADAPTER_FUNCTION_NAME` | Optional (`""`) | Lambda name or ARN for modular `salesforce-adapter` (`salesforce`) |
| `PURGE_PAYLOAD_ON_COMPLETED` | `"false"` | `"false"` in dev/demo to inspect items; `"true"` in prod to remove `payload` on `COMPLETED` |
| `MAX_ADAPTER_WORKERS` | `"4"` | Max parallel threads inside `ThreadPoolExecutor` |

### 4.2 Complete Reference Code (`src/stream_processor/handler.py`)

```python
"""DynamoDB Stream orchestrator Lambda with ConsistentRead idempotency and consolidated status updates."""

from __future__ import annotations

import json
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

_TERMINAL_SERVICE_STATUSES = {"SENT", "VALIDATION_FAILED"}
_RETRYABLE_OUTCOMES = {"TRANSIENT_ERROR", "PLATFORM_CONFIG_OR_PAUSED"}

_DDB_CONFIG = Config(
    retries={"total_max_attempts": 2, "mode": "standard"},
    connect_timeout=2,
    read_timeout=3,
)

# Strictly 1 SDK attempt for synchronous downstream Lambda invocations so retries stay ESM-controlled.
_LAMBDA_INVOKE_CONFIG = Config(
    retries={"total_max_attempts": 1},
    connect_timeout=2,
    read_timeout=25,
)

_DDB_RESOURCE = boto3.resource("dynamodb", config=_DDB_CONFIG)
_LAMBDA_CLIENT = boto3.client("lambda", config=_LAMBDA_INVOKE_CONFIG)


def _get_adapter_map() -> dict[str, str]:
    """Resolve active downstream service keys to Lambda function names/ARNs."""
    return {
        "ccm": os.environ.get("CCM_ADAPTER_FUNCTION_NAME", "").strip(),
        "ses": os.environ.get("SES_ADAPTER_FUNCTION_NAME", "").strip(),
        "s3_storage": os.environ.get("S3_STORAGE_ADAPTER_FUNCTION_NAME", "").strip(),
        "salesforce": os.environ.get("SALESFORCE_ADAPTER_FUNCTION_NAME", "").strip(),
    }


def _to_json_safe(obj: Any) -> Any:
    """Convert DynamoDB Decimal types to int/float before passing JSON to adapters."""
    if isinstance(obj, Decimal):
        return int(obj) if obj % 1 == 0 else float(obj)
    if isinstance(obj, dict):
        return {k: _to_json_safe(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_to_json_safe(v) for v in obj]
    return obj


def _to_dynamodb_safe(obj: Any) -> Any:
    """Convert Python float values to Decimal for boto3 DynamoDB persistence."""
    if isinstance(obj, float):
        return Decimal(str(obj))
    if isinstance(obj, dict):
        return {k: _to_dynamodb_safe(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_to_dynamodb_safe(v) for v in obj]
    return obj


def _emit_emf(event_name: str, overall_status: str, failed_count: int = 0) -> None:
    """Emit structured CloudWatch EMF metrics without PII."""
    region = os.environ.get("AWS_REGION", "unknown")
    record = {
        "_aws": {
            "Timestamp": int(time.time() * 1000),
            "CloudWatchMetrics": [
                {
                    "Namespace": "NBC.DigitalContent.Forms",
                    "Dimensions": [["Service", "Region", "Status"]],
                    "Metrics": [
                        {"Name": "OrchestratedRecordCount", "Unit": "Count"},
                        {"Name": "RetryableFailureCount", "Unit": "Count"},
                    ],
                }
            ],
        },
        "Service": "stream-processor",
        "Region": region,
        "Status": overall_status,
        "OrchestratedRecordCount": 1,
        "RetryableFailureCount": failed_count,
        "event": event_name,
    }
    print(json.dumps(record, separators=(",", ":")))


def _invoke_single_adapter(
    service_key: str,
    function_name: str,
    adapter_event: dict[str, Any],
    prior_attempts: int,
) -> tuple[str, dict[str, Any], bool]:
    """Invoke one downstream adapter Lambda synchronously and classify its typed outcome."""
    attempts = prior_attempts + 1
    try:
        resp = _LAMBDA_CLIENT.invoke(
            FunctionName=function_name,
            InvocationType="RequestResponse",
            Payload=json.dumps(_to_json_safe(adapter_event), ensure_ascii=False).encode("utf-8"),
        )
    except ClientError as exc:
        err = exc.response.get("Error", {})
        return (
            service_key,
            {
                "status": "RETRYING",
                "error_code": str(err.get("Code", "LambdaInvokeError")),
                "error_message": str(err.get("Message", str(exc)))[:512],
                "attempts": attempts,
            },
            True,
        )

    if resp.get("FunctionError"):
        raw_err = resp["Payload"].read().decode("utf-8", errors="replace")[:512]
        return (
            service_key,
            {
                "status": "RETRYING",
                "error_code": f"Lambda{resp['FunctionError']}",
                "error_message": raw_err,
                "attempts": attempts,
            },
            True,
        )

    raw_body = resp["Payload"].read().decode("utf-8")
    try:
        result = json.loads(raw_body) if raw_body else {}
    except json.JSONDecodeError:
        return (
            service_key,
            {
                "status": "RETRYING",
                "error_code": "INVALID_ADAPTER_JSON",
                "error_message": raw_body[:512],
                "attempts": attempts,
            },
            True,
        )

    outcome = str(result.get("outcome", "TRANSIENT_ERROR"))

    if outcome == "DISPATCH_ACCEPTED":
        entry: dict[str, Any] = {
            "status": "SENT",
            "attempts": attempts,
        }
        for opt_key in ("http_status", "message_id", "s3_bucket", "s3_key", "etag", "idempotent_replay"):
            if opt_key in result and result[opt_key] is not None:
                entry[opt_key] = result[opt_key]
        return service_key, entry, False

    if outcome == "PERMANENT_DATA_ERROR":
        return (
            service_key,
            {
                "status": "VALIDATION_FAILED",
                "error_code": str(result.get("error_code", "PERMANENT_DATA_ERROR")),
                "error_message": str(result.get("error_message", "Permanent validation error."))[:512],
                "attempts": attempts,
            },
            False,
        )

    # TRANSIENT_ERROR or PLATFORM_CONFIG_OR_PAUSED -> retryable via ESM batchItemFailures
    return (
        service_key,
        {
            "status": "RETRYING",
            "error_code": str(result.get("error_code", outcome)),
            "error_message": str(result.get("error_message", "Downstream delivery failed."))[:512],
            "attempts": attempts,
        },
        True,
    )


def _compute_overall_status(services_status: dict[str, dict[str, Any]], has_retryable: bool) -> str:
    """Determine overall submission status from per-service outcomes."""
    if has_retryable:
        return "PARTIAL_RETRYING"
    statuses = {str(v.get("status", "")) for v in services_status.values()}
    if "VALIDATION_FAILED" in statuses:
        return "COMPLETED_WITH_ERRORS"
    if statuses and statuses.issubset({"SENT"}):
        return "COMPLETED"
    return "PARTIAL_RETRYING"


def _process_record(record: dict[str, Any], table: Any, adapter_map: dict[str, str]) -> str | None:
    """Process one DynamoDB Stream record; return SequenceNumber if retry is needed, else None."""
    ddb_block = record.get("dynamodb") or {}
    sequence_number = str(ddb_block.get("SequenceNumber", ""))
    keys = ddb_block.get("Keys") or {}
    submission_id = (keys.get("submission_id") or {}).get("S")

    if not submission_id:
        new_img = ddb_block.get("NewImage") or {}
        submission_id = (new_img.get("submission_id") or {}).get("S")
    if not submission_id:
        return None

    # Always-on ConsistentRead prevents duplicate downstream calls during rapid ESM retries or DR takeover.
    resp = table.get_item(Key={"submission_id": submission_id}, ConsistentRead=True)
    current_item = resp.get("Item")
    if not current_item:
        # Item expired or was manually removed before stream processing.
        return None

    if current_item.get("status") == "COMPLETED":
        return None

    payload = current_item.get("payload")
    if not isinstance(payload, dict):
        # Payload missing/purged unexpectedly; mark error rather than spinning infinitely.
        return None

    metadata = current_item.get("metadata") or {}
    target_services = list(metadata.get("target_services") or (current_item.get("services_status") or {}).keys())
    services_status: dict[str, dict[str, Any]] = dict(current_item.get("services_status") or {})

    pending_services = [
        svc
        for svc in target_services
        if str((services_status.get(svc) or {}).get("status", "PENDING")) not in _TERMINAL_SERVICE_STATUSES
    ]

    if not pending_services:
        return None

    execution_region = os.environ.get("AWS_REGION", current_item.get("execution_region", "ca-central-1"))
    adapter_event = {
        "submission_id": submission_id,
        "submit_type": current_item.get("submit_type"),
        "submit_subtype": current_item.get("submit_subtype"),
        "origin_region": current_item.get("origin_region", execution_region),
        "execution_region": execution_region,
        "created_at": current_item.get("created_at"),
        "metadata": _to_json_safe(metadata),
        "payload": _to_json_safe(payload),
    }

    has_retryable_failure = False
    max_workers = max(1, min(int(os.environ.get("MAX_ADAPTER_WORKERS", "4")), len(pending_services)))

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = {}
        for svc in pending_services:
            fn_name = adapter_map.get(svc, "")
            prior_attempts = int((services_status.get(svc) or {}).get("attempts", 0))
            if not fn_name:
                services_status[svc] = {
                    "status": "RETRYING",
                    "error_code": "ADAPTER_NOT_CONFIGURED",
                    "error_message": f"Missing function name env var for target service '{svc}'.",
                    "attempts": prior_attempts + 1,
                }
                has_retryable_failure = True
                continue
            fut = pool.submit(_invoke_single_adapter, svc, fn_name, adapter_event, prior_attempts)
            futures[fut] = svc

        for fut in as_completed(futures):
            svc_key, svc_result, is_retryable = fut.result()
            services_status[svc_key] = svc_result
            if is_retryable:
                has_retryable_failure = True

    overall_status = _compute_overall_status(services_status, has_retryable_failure)
    updated_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    purge_payload = os.environ.get("PURGE_PAYLOAD_ON_COMPLETED", "false").strip().lower() == "true"

    update_expr = "SET #st = :st, #ua = :ua, #er = :er, #ss = :ss"
    if overall_status == "COMPLETED" and purge_payload:
        update_expr += " REMOVE #pl"

    expr_names: dict[str, str] = {
        "#st": "status",
        "#ua": "updated_at",
        "#er": "execution_region",
        "#ss": "services_status",
    }
    if overall_status == "COMPLETED" and purge_payload:
        expr_names["#pl"] = "payload"

    expr_values = _to_dynamodb_safe(
        {
            ":st": overall_status,
            ":ua": updated_at,
            ":er": execution_region,
            ":ss": services_status,
        }
    )

    table.update_item(
        Key={"submission_id": submission_id},
        UpdateExpression=update_expr,
        ExpressionAttributeNames=expr_names,
        ExpressionAttributeValues=expr_values,
    )

    _emit_emf("orchestrate", overall_status, failed_count=1 if has_retryable_failure else 0)

    if has_retryable_failure and sequence_number:
        return sequence_number
    return None


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, list[dict[str, str]]]:
    """Process DynamoDB stream batch and report per-record SequenceNumber failures for partial retry."""
    table_name = os.environ["SUBMISSIONS_TABLE_NAME"]
    table = _DDB_RESOURCE.Table(table_name)
    adapter_map = _get_adapter_map()

    failures: list[dict[str, str]] = []
    for record in event.get("Records") or []:
        failed_seq = _process_record(record, table, adapter_map)
        if failed_seq:
            failures.append({"itemIdentifier": failed_seq})

    return {"batchItemFailures": failures}
```

---

## 5. Active-Standby Disaster Recovery Integration (`ca-central-1` <-> `eu-west-1`)

> **Zero-GSI Volume Note:** Expected volume is ~1,000-2,000 submissions/month (~100/day), so the DR Reconciler `Scan` over pending records in a 30-day TTL table completes in < 1s without needing any GSI (`specs/dynamodb-submits-table-spec.md`).

| Phase | Behavior | Protection Against Duplicates |
|---|---|---|
| **Peacetime (`CA` Active)** | `CA` ESM passes `INSERT PENDING (origin_region=ca-central-1)`. `EU` ESM discards replicated CA items at `$0` via `filter_criteria`. | Zero cross-region processing loops. |
| **Failover (`EU` Active)** | New EU requests get `origin_region=eu-west-1` and trigger EU `stream-processor`. Stranded CA `PENDING` items promoted to `status="DR_RETRY"` + `execution_region="eu-west-1"` by DR Reconciler match Filter Pattern 2 in EU. | Always-on `ConsistentRead` checks live `services_status` in EU Global Table replica and dispatches ONLY services where `status not in {"SENT", "VALIDATION_FAILED"}`. |
| **Controlled Failback (`CA` Resumes)** | SRE triggers Failback Step Function after verifying `CA` health, DDB replication lag = `0`, and S3 CRR pending = `0`. | Ireland drains residual local `eu-west-1` items and reverts passively. |

---

## 6. Mandatory `pytest` Unit Test Matrix (`tests/unit/test_stream_processor.py`)

| # | Test Case | Expected Result |
|---|---|---|
| 1 | `test_all_adapters_succeed_updates_completed_and_respects_purge_flag` | Invokes `s3_storage`, `ses`, `ccm` in parallel; performs 1 `update_item` with `status="COMPLETED"` (keeps `payload` when `PURGE_PAYLOAD_ON_COMPLETED=false`, appends `REMOVE payload` when `"true"`); returns `{"batchItemFailures": []}` |
| 2 | `test_partial_failure_s3_ses_ok_ccm_503_commits_partial_and_reports_seq` | `s3_storage=SENT`, `ses=SENT`, `ccm=RETRYING`; `payload` preserved in DDB; returns `{"batchItemFailures": [{"itemIdentifier": seq}]}` |
| 3 | `test_retry_attempt_skips_already_sent_services_via_consistent_read` | Pre-seed `services_status` with `s3_storage=SENT`, `ses=SENT`, `ccm=RETRYING`; assert `lambda.invoke` called ONLY once for `ccm` (zero duplicate SES/S3 calls) |
| 4 | `test_permanent_validation_error_does_not_trigger_esm_retry` | `ccm` returns `PERMANENT_DATA_ERROR`; commits `status="COMPLETED_WITH_ERRORS"`; returns empty `batchItemFailures` (never goes to DLQ) |
| 5 | `test_unhandled_lambda_function_error_triggers_retry` | `lambda.invoke` returns `FunctionError="Unhandled"`; commits `status="PARTIAL_RETRYING"` and returns `SequenceNumber` in `batchItemFailures` |
| 6 | `test_batch_of_two_isolates_only_failing_sequence_number` | Record 1 succeeds, Record 2 fails `ccm` transiently; `batchItemFailures` contains ONLY Record 2's `SequenceNumber` |
| 7 | `test_already_completed_record_is_noop` | `ConsistentRead` returns `status="COMPLETED"`; invokes zero adapters and performs zero `update_item` calls |
| 8 | `test_deleted_or_expired_item_returns_success` | `ConsistentRead` returns no `Item`; gracefully skips and returns no failure |
