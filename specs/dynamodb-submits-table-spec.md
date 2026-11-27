# DynamoDB Submissions Table (`form-submits`) -- Agent Implementation Specification (`AppID 3032`)

> **Target Repository:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`
> **Workspace Mode Note:** Reference blueprint and implementation specification only. Do NOT run deploy commands from the brainstorming workspace.
> **Scope:** Terraform module `terraform/02-storage/dynamodb_submits.tf`, Global Table active-standby replication (`ca-central-1` <-> `eu-west-1`), `NEW_AND_OLD_IMAGES` stream contract, Zero-GSI FinOps rationale (~1,000-2,000 submissions/month, ~100/day), complete JSON item lifecycle (`PENDING`, `PARTIAL_RETRYING`, `COMPLETED`, `DR_RETRY`), and operational constraints/alarms.

---

## 1. Overview & Architecture Role

`form-submits` (`digitalcontent-{stage}-3032-storage-submits`) is the central persistence store and asynchronous event backbone of the NBC Digital Content Form Submission Platform (`AppID 3032`). Every validated submission is persisted here first (`HTTP 202 Accepted` returns immediately after `PutItem`), and DynamoDB Streams drives downstream delivery via `stream-processor`.

### 1.1 Architectural & FinOps Design Decisions
1. **Billing Mode (`PAY_PER_REQUEST`):** On-demand capacity prevents throttling spikes without provisioning idle RCUs/WCUs during low-traffic windows (~100 submissions/day).
2. **Primary Key Only (`submission_id` String, `nbc-<uuidv7>`) & Zero GSIs:**
   - **Why Zero GSIs:** Confirmed production volume is ~1,000-2,000 submissions/month (~100/day), giving < 3,000 active items inside the 30-day TTL window.
   - `dr_reconcile_stream.py` can `Scan` a < 3,000-item table with `FilterExpression` (`#st IN (:p, :pr)`) in < 1 second at near-$0.00 cost. Maintaining any GSI on a 30-day write-heavy table would double storage/write/replication costs without delivering operational value at this scale.
3. **Stream View Type (`NEW_AND_OLD_IMAGES`):** Mandatory so AWS Lambda ESM `filter_criteria` can compare `OldImage.status.S` vs `NewImage.status.S` at `$0.00` control-plane cost (for example, triggering `DR_RETRY` only when status transitions into `"DR_RETRY"`).
4. **30-Day TTL (`ttl` Epoch Seconds) & Law 25 Strategy:**
   - All items carry `ttl = epoch_now + 2592000` (30 days) for automatic DynamoDB expiration at `$0` write cost.
   - **Dev/Demo Default:** Keep full `payload` and `metadata` intact even after `COMPLETED` (`PURGE_PAYLOAD_ON_COMPLETED = "false"`) so teams can inspect records live during demos.
   - **Production Law 25 Readiness:** Toggle `PURGE_PAYLOAD_ON_COMPLETED = "true"` in prod when ready to strip top-level `payload` (`REMOVE payload`) immediately upon `COMPLETED`.
5. **Global Table Limit (AWS Constraint):** Limit DynamoDB Global Table streams to **1 Lambda Event Source Mapping reader per shard per region** (`stream-processor` is the sole regional reader).

---

## 2. Terraform Reference Blueprint (`terraform/02-storage/dynamodb_submits.tf`)

```hcl
resource "aws_dynamodb_table" "submits" {
  name                        = "digitalcontent-${var.stage}-3032-storage-submits"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "submission_id"
  stream_enabled              = true
  stream_view_type            = "NEW_AND_OLD_IMAGES"
  deletion_protection_enabled = var.is_prod

  attribute {
    name = "submission_id"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  server_side_encryption {
    enabled     = true
    kms_key_arn = var.kms_key_arn
  }

  point_in_time_recovery {
    enabled = var.is_prod
  }

  # Global Table replica in eu-west-1 (Hot-Standby DR in Production only)
  dynamic "replica" {
    for_each = var.enable_dr_replication ? [var.peer_region] : []
    content {
      region_name            = replica.value
      kms_key_arn            = var.peer_kms_key_arn
      point_in_time_recovery = var.is_prod
      propagate_tags         = true
    }
  }

  tags = merge(local.common_tags, {
    Name       = "digitalcontent-${var.stage}-3032-storage-submits"
    DataClass  = "Confidential-PII"
    Compliance = "Law25"
  })
}

output "submits_table_name" {
  description = "Name of the DynamoDB submissions table for 03-compute consumption"
  value       = aws_dynamodb_table.submits.name
}

output "submits_table_arn" {
  description = "ARN of the DynamoDB submissions table for 03-compute IAM policies"
  value       = aws_dynamodb_table.submits.arn
}

output "submits_stream_arn" {
  description = "ARN of the DynamoDB NEW_AND_OLD_IMAGES stream for 03-compute ESM"
  value       = aws_dynamodb_table.submits.stream_arn
}
```

### 2.1 Global Table & Multi-Region Deployment Notes
- **Non-Prod (`dev`, `qa`, `stage` in `ca-central-1`):** `enable_dr_replication = false`, `is_prod = false`. Single-region table with streams enabled and `NEW_AND_OLD_IMAGES`.
- **Prod (`ca-central-1` Primary <-> `eu-west-1` DR):** `enable_dr_replication = true`, `is_prod = true`. DynamoDB Global Tables v2019.11.21 replicates items bidirectionally in < 1 second using last-writer-wins concurrency.
- **Regional ESM Isolation:** Both regions share the same `NEW_AND_OLD_IMAGES` stream contract, while regional ESM `filter_criteria` ensures `eu-west-1` discards `INSERT PENDING` records stamped with `origin_region = "ca-central-1"` at `$0.00`.

---

## 3. Complete Item Schema & Lifecycle Examples

### 3.1 Attribute Reference

| Attribute | Type | Purpose |
|---|---|---|
| `submission_id` | `S` (PK) | Prefixed RFC 9562 UUIDv7 (`nbc-019a5d3b-...`) |
| `form_id` | `S` | Composite key `{submit_type}_{submit_subtype}` |
| `submit_type` | `S` | Top-level form family (e.g., `contact_us`) |
| `submit_subtype` | `S` | Specific form subtype (e.g., `retail_banking`) |
| `status` | `S` | Top-level state: `PENDING` \| `PARTIAL_RETRYING` \| `COMPLETED` \| `COMPLETED_WITH_ERRORS` \| `DR_RETRY` |
| `origin_region` | `S` | Region where `submits-handler` ingested the request (`ca-central-1` or `eu-west-1`) |
| `execution_region` | `S` | Region executing the current `stream-processor` orchestration |
| `created_at` / `updated_at` | `S` | ISO-8601 UTC timestamps |
| `ttl` | `N` | Unix epoch seconds (`created_at + 30 days`) |
| `metadata` | `M` | Target services, reCAPTCHA audit object, and raw HTTP caller metadata (`origin`, `referer`, `x_page_url`, `page_url`, `user_agent`, `client_ip`) |
| `payload` | `M` | Clean UTF-8 form fields (no `_`-prefixed keys) |
| `services_status` | `M` | Per-service execution tracking (`PENDING`, `SENT`, `RETRYING`, `VALIDATION_FAILED`) |

### 3.2 Lifecycle Stage 1: `PENDING` (Written by `submits-handler`)

```json
{
  "submission_id": "nbc-019a5d3b-4c21-71a0-8f12-9e3c1b2a4d5f",
  "form_id": "contact_us_retail_banking",
  "submit_type": "contact_us",
  "submit_subtype": "retail_banking",
  "status": "PENDING",
  "origin_region": "ca-central-1",
  "execution_region": "ca-central-1",
  "created_at": "2026-11-27T14:52:00.123456Z",
  "updated_at": "2026-11-27T14:52:00.123456Z",
  "ttl": 1798469520,
  "metadata": {
    "submission_id": "nbc-019a5d3b-4c21-71a0-8f12-9e3c1b2a4d5f",
    "form_id": "contact_us_retail_banking",
    "submit_type": "contact_us",
    "submit_subtype": "retail_banking",
    "target_services": ["ses", "s3_storage"],
    "origin_region": "ca-central-1",
    "execution_region": "ca-central-1",
    "created_at": "2026-11-27T14:52:00.123456Z",
    "recaptcha": {
      "enabled": true,
      "mode": "mock",
      "passed": true,
      "score": 0.91,
      "min_score": 0.5,
      "action": "submit_retail"
    },
    "caller": {
      "origin": "https://www.nbc.ca",
      "referer": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "x_page_url": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "page_url": "https://www.nbc.ca/personal/contact-us?utm_source=demo&lang=fr",
      "user_agent": "Mozilla/5.0",
      "client_ip": "198.51.100.42"
    }
  },
  "payload": {
    "client_email": "jean.dupont@nbc.ca",
    "first_name": "Jean",
    "last_name": "Dupont",
    "message": "Bonjour, j'aimerais ouvrir un compte."
  },
  "services_status": {
    "ses": {"status": "PENDING"},
    "s3_storage": {"status": "PENDING"}
  }
}
```

### 3.3 Lifecycle Stage 2: `PARTIAL_RETRYING` (Example: `s3_storage` + `ses` Succeeded, `ccm` Transient 503)

```json
{
  "submission_id": "nbc-019a5d3b-4c21-71a0-91a4-7b2c3d4e5f6a",
  "form_id": "contact_us_wealth_management",
  "submit_type": "contact_us",
  "submit_subtype": "wealth_management",
  "status": "PARTIAL_RETRYING",
  "origin_region": "ca-central-1",
  "execution_region": "ca-central-1",
  "created_at": "2026-11-27T14:55:00.000000Z",
  "updated_at": "2026-11-27T14:55:02.410000Z",
  "ttl": 1798469700,
  "metadata": {
    "submission_id": "nbc-019a5d3b-4c21-71a0-91a4-7b2c3d4e5f6a",
    "form_id": "contact_us_wealth_management",
    "submit_type": "contact_us",
    "submit_subtype": "wealth_management",
    "target_services": ["ccm", "ses", "salesforce", "s3_storage"],
    "origin_region": "ca-central-1",
    "execution_region": "ca-central-1",
    "created_at": "2026-11-27T14:55:00.000000Z"
  },
  "payload": {
    "user_email": "sophie.martin@nbc.ca",
    "phone": "+15145550188",
    "first_name": "Sophie",
    "last_name": "Martin"
  },
  "services_status": {
    "s3_storage": {
      "status": "SENT",
      "attempts": 1,
      "http_status": 200,
      "s3_bucket": "digitalcontent-dev-3032-storage-submits-archive-ca-central-1",
      "s3_key": "submissions/submit_type=contact_us/submit_subtype=wealth_management/dt=2026-11-27/nbc-019a5d3b-4c21-71a0-91a4-7b2c3d4e5f6a.json",
      "idempotent_replay": false
    },
    "ses": {
      "status": "SENT",
      "attempts": 1,
      "message_id": "010f019a5d3b-9910"
    },
    "salesforce": {
      "status": "SENT",
      "attempts": 1,
      "http_status": 201
    },
    "ccm": {
      "status": "RETRYING",
      "error_code": "CCM_HTTP_503",
      "error_message": "Upstream service unavailable",
      "attempts": 1
    }
  }
}
```

### 3.4 Lifecycle Stage 3: `COMPLETED` vs `DR_RETRY`
- **`COMPLETED` (Dev/Demo Mode, `PURGE_PAYLOAD_ON_COMPLETED=false`):** All keys inside `services_status` have `status = "SENT"`, top-level `status = "COMPLETED"`, and `payload` stays visible in the table for demo inspection until 30-day TTL expiration.
- **`COMPLETED` (Prod Hardened Mode, `PURGE_PAYLOAD_ON_COMPLETED=true`):** `stream-processor` appends `REMOVE payload` inside the same single `UpdateItem` call, leaving only `metadata` and `services_status` until 30-day TTL.
- **`DR_RETRY`:** Triggered via operator replay (`specs/sqs-stream-dlq-spec.md`) or `scripts/dr_reconcile_stream.py`: sets `status = "DR_RETRY"` and `execution_region = "<CURRENT_REGION>"`, matching ESM Filter Pattern 2 cleanly.

---

## 4. CloudWatch Alarms & Operational Guardrails

| Alarm Name | Metric & Condition | Period / Eval | `treat_missing_data` | Scope |
|---|---|---|---|---|
| `submits-ddb-system-errors` | `AWS/DynamoDB SystemErrors > 0` (`TableName = form-submits`) | `60s` / `1 of 1` | `notBreaching` | Dev & Prod |
| `submits-ddb-throttled-requests` | `AWS/DynamoDB ThrottledRequests > 0` | `60s` / `1 of 1` | `notBreaching` | Dev & Prod |
| `submits-ddb-replication-latency` | `AWS/DynamoDB ReplicationLatency Average > 5000` (5s) | `60s` / `3 of 3` | `notBreaching` | Prod only |

---

## 5. Implementation Checklist
- [ ] Provision `terraform/02-storage/dynamodb_submits.tf` with `billing_mode = "PAY_PER_REQUEST"`, `NEW_AND_OLD_IMAGES` streams, `ttl`, KMS CMK encryption, and conditional Global Table `replica` for Prod.
- [ ] Export `submits_table_name`, `submits_table_arn`, and `submits_stream_arn` to `03-compute`.
- [ ] Confirm **1 Lambda ESM reader per shard per region** (`stream-processor` only).
- [ ] Configure `SystemErrors`, `ThrottledRequests`, and (Prod) `ReplicationLatency` alarms.
