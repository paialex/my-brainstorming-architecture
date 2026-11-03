# =============================================================================
# Custom Datadog Monitors for AppID 3032 — NONPROD (development & staging)
# Location in Day-0 Repo: manifests/3032/nonprod/custom_monitors.tf
# IMPORTANT: Do NOT declare `terraform {}` or `provider "datadog" {}` blocks here!
#            The Day-0 generator automatically emits `providers.tf`.
# =============================================================================

locals {
  nonprod_notify = "@teams-digitalcontent-nonprod-alerts"
  common_tags = [
    "day0:true",
    "bnc_applicationid:3032",
    "service:digitalcontent",
    "support_group:SUPPORT-AEM",
    "managed_by:day0-custom-tf"
  ]
}

# -----------------------------------------------------------------------------
# 1. SQS Dead-Letter Queue (stream-dlq) Non-Empty Alert
# Triggers when any record exhausts all 3 ESM retry attempts in stream-processor
# -----------------------------------------------------------------------------
resource "datadog_monitor" "sqs_stream_dlq_non_empty_nonprod" {
  name               = "[3032][NonProd][SQS] Form Submissions Dead-Letter Queue (stream-dlq) has visible messages on {{queuename.name}}"
  type               = "query alert"
  query              = "max(last_5m):max:aws.sqs.approximate_number_of_messages_visible{bnc_applicationid:3032,queuename:digitalcontent-*-stream-dlq} by {env,queuename} > 0"
  notify_no_data     = false
  renotify_interval  = 60
  evaluation_delay   = 60
  include_tags       = true

  monitor_thresholds {
    critical = 0
  }

  message = <<-EOT
    ## 🚨 Dead-Letter Queue Alert (`stream-dlq`) — Non-Production
    One or more form submissions in **{{env.name}}** failed all 3 Event Source Mapping (ESM) retry attempts in `stream-processor` and were routed to `{{queuename.name}}`.

    * **Application:** `3032` (`digitalcontent`)
    * **Environment:** `{{env.name}}`
    * **Queue:** `{{queuename.name}}`
    * **Action:** Check CloudWatch Logs for `digitalcontent-{{env.name}}-compute-stream-processor` filtered by `"level": "ERROR"` or `"status": "PARTIAL_FAILURE"`.

    ${local.nonprod_notify}
  EOT

  tags = concat(local.common_tags, ["component:sqs-dlq", "severity:p2"])
}

# -----------------------------------------------------------------------------
# 2. API Gateway HTTP API v2 (04-api) 5xx Error Rate Alert
# -----------------------------------------------------------------------------
resource "datadog_monitor" "apigw_http_5xx_rate_nonprod" {
  name               = "[3032][NonProd][APIGW] HTTP API v2 5xx Server Error Rate > 5% on {{apiname.name}}"
  type               = "query alert"
  query              = "sum(last_5m):( sum:aws.apigateway.5xx{bnc_applicationid:3032} by {env,apiname}.as_count() / sum:aws.apigateway.count{bnc_applicationid:3032} by {env,apiname}.as_count() ) * 100 > 5"
  notify_no_data     = false
  evaluation_delay   = 60
  include_tags       = true

  monitor_thresholds {
    warning  = 2
    critical = 5
  }

  message = <<-EOT
    ## ⚠️ API Gateway HTTP API v2 (`04-api`) 5xx Error Rate Elevated
    * **API Name:** `{{apiname.name}}`
    * **Environment:** `{{env.name}}`
    * **Action:** Inspect `submits-handler` Lambda logs and Vault/KMS connectivity.

    ${local.nonprod_notify}
  EOT

  tags = concat(local.common_tags, ["component:api-gateway", "severity:p3"])
}

# -----------------------------------------------------------------------------
# 3. Permanent Downstream 4xx Poison-Pill / Field-Mapping Failure Alert (EMF)
# -----------------------------------------------------------------------------
resource "datadog_monitor" "emf_permanent_service_failures_nonprod" {
  name               = "[3032][NonProd][EMF] Permanent 4xx Downstream or Field Mapping Failure for {{formtype.name}} -> {{targetservice.name}}"
  type               = "query alert"
  query              = "sum(last_15m):sum:NBC.DigitalContent.Forms.PermanentServiceFailures{bnc_applicationid:3032} by {env,targetservice,formtype}.as_count() > 0"
  notify_no_data     = false
  include_tags       = true

  monitor_thresholds {
    critical = 0
  }

  message = <<-EOT
    ## ⚠️ Permanent `4xx` Downstream Failure (Poison Pill Isolated)
    A submission for form **`{{formtype.name}}`** targeting service **`{{targetservice.name}}`** returned a permanent `4xx` validation/mapping error and was marked `FAILED_PERMANENT` (not retried in ESM).
    * **Action:** Verify `<service>-mappings.json` (`ccm-mappings.json` / `ses-mappings.json`) for form `{{formtype.name}}`.

    ${local.nonprod_notify}
  EOT

  tags = concat(local.common_tags, ["component:stream-processor", "severity:p3"])
}
