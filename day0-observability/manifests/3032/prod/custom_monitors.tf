# =============================================================================
# Custom Datadog Monitors for AppID 3032 — PROD (production & production_dr)
# Location in Day-0 Repo: manifests/3032/prod/custom_monitors.tf
# IMPORTANT: Do NOT declare `terraform {}` or `provider "datadog" {}` blocks here!
#            The Day-0 generator automatically emits `providers.tf`.
# =============================================================================

locals {
  prod_notify_p1 = "@servicenow-SUPPORT-AEM @teams-digitalcontent-prod-alerts"
  prod_notify_p2 = "@servicenow-SUPPORT-AEM @teams-digitalcontent-prod-alerts"
  common_tags = [
    "day0:true",
    "bnc_applicationid:3032",
    "service:digitalcontent",
    "support_group:SUPPORT-AEM",
    "managed_by:day0-custom-tf"
  ]
}

# -----------------------------------------------------------------------------
# 1. [P1] SQS Dead-Letter Queue (stream-dlq) Non-Empty Alert
# Triggers immediately when any production submission exhausts all 3 ESM retries
# -----------------------------------------------------------------------------
resource "datadog_monitor" "sqs_stream_dlq_non_empty_prod" {
  name               = "[3032][PROD][P1][SQS] Form Submissions Dead-Letter Queue (stream-dlq) has visible messages on {{queuename.name}}"
  type               = "query alert"
  query              = "max(last_5m):max:aws.sqs.approximate_number_of_messages_visible{bnc_applicationid:3032,queuename:digitalcontent-*-stream-dlq} by {env,queuename} > 0"
  notify_no_data     = false
  renotify_interval  = 30
  evaluation_delay   = 60
  include_tags       = true

  monitor_thresholds {
    critical = 0
  }

  message = <<-EOT
    ## 🚨 [P1] Production Dead-Letter Queue Alert (`stream-dlq`)
    One or more customer form submissions in **{{env.name}}** failed all 3 Event Source Mapping (ESM) retry attempts in `stream-processor` and landed in `{{queuename.name}}`.

    * **Application:** `3032` (`digitalcontent`)
    * **Environment:** `{{env.name}}` (`production` in `ca-central-1` or `production_dr` in `eu-west-1`)
    * **Queue:** `{{queuename.name}}`
    * **Immediate Runbook Action:**
      1. Check CloudWatch Logs Insights for `digitalcontent-*-compute-stream-processor` with `overall_status = "PARTIAL_FAILURE"`.
      2. Check downstream health of Bank CCM (`5712`), Central SES (`6400`), or Okta (`oauth-token-fetcher`).
      3. Once downstream outage is resolved, trigger DLQ / `DR_RETRY` replay for the affected submission IDs.

    ${local.prod_notify_p1}
  EOT

  tags = concat(local.common_tags, [
    "component:sqs-dlq",
    "severity:p1",
    "tag_service_now_assigned_group:SUPPORT-AEM"
  ])
}

# -----------------------------------------------------------------------------
# 2. [P1/P2] API Gateway HTTP API v2 (04-api) 5xx Error Rate Alert
# -----------------------------------------------------------------------------
resource "datadog_monitor" "apigw_http_5xx_rate_prod" {
  name               = "[3032][PROD][APIGW] HTTP API v2 5xx Server Error Rate > 2% on {{apiname.name}}"
  type               = "query alert"
  query              = "sum(last_5m):( sum:aws.apigateway.5xx{bnc_applicationid:3032} by {env,apiname}.as_count() / sum:aws.apigateway.count{bnc_applicationid:3032} by {env,apiname}.as_count() ) * 100 > 2"
  notify_no_data     = false
  evaluation_delay   = 60
  include_tags       = true

  monitor_thresholds {
    warning  = 1
    critical = 2
  }

  message = <<-EOT
    ## 🚨 [PROD] API Gateway HTTP API v2 (`04-api`) 5xx Error Rate > 2%
    Customer form submissions are experiencing `5xx` errors at the ingress gateway (`{{apiname.name}}` in `{{env.name}}`).
    * **Action:** Check `submits-handler` Lambda errors, DynamoDB `form-submits` latency, and consider F5 BIG-IP failover to `production_dr` (`eu-west-1`) if regional outage persists.

    ${local.prod_notify_p1}
  EOT

  tags = concat(local.common_tags, [
    "component:api-gateway",
    "severity:p1",
    "tag_service_now_assigned_group:SUPPORT-AEM"
  ])
}

# -----------------------------------------------------------------------------
# 3. [P2] API Gateway HTTP API v2 (04-api) p95 Integration Latency > 1500ms
# -----------------------------------------------------------------------------
resource "datadog_monitor" "apigw_http_p95_latency_prod" {
  name               = "[3032][PROD][APIGW] HTTP API v2 p95 Integration Latency > 1500ms on {{apiname.name}}"
  type               = "query alert"
  query              = "avg(last_5m):p95:aws.apigateway.integration_latency{bnc_applicationid:3032} by {env,apiname} > 1500"
  notify_no_data     = false
  evaluation_delay   = 60
  include_tags       = true

  monitor_thresholds {
    warning  = 800
    critical = 1500
  }

  message = <<-EOT
    ## ⚠️ [PROD] Elevated Form Ingestion Latency (`p95 > 1.5s`)
    * **API Name:** `{{apiname.name}}` (`{{env.name}}`)
    * **Action:** Check if Google reCAPTCHA or HashiCorp Vault is experiencing latency (and verify if `VaultFallbackActivated` EMF metric is active).

    ${local.prod_notify_p2}
  EOT

  tags = concat(local.common_tags, [
    "component:api-gateway",
    "severity:p2",
    "tag_service_now_assigned_group:SUPPORT-AEM"
  ])
}

# -----------------------------------------------------------------------------
# 4. [P2] Permanent Downstream Data / Field-Mapping Failure Alert (PERMANENT_DATA_ERROR)
# -----------------------------------------------------------------------------
resource "datadog_monitor" "emf_permanent_service_failures_prod" {
  name               = "[3032][PROD][EMF] Permanent Data or Field Mapping Failure for {{formtype.name}} -> {{targetservice.name}}"
  type               = "query alert"
  query              = "sum(last_15m):sum:NBC.DigitalContent.Forms.PermanentServiceFailures{bnc_applicationid:3032} by {env,targetservice,formtype}.as_count() > 2"
  notify_no_data     = false
  include_tags       = true

  monitor_thresholds {
    warning  = 0
    critical = 2
  }

  message = <<-EOT
    ## ⚠️ [PROD] Permanent Data / Mapping Failure (`FAILED_PERMANENT`)
    Submissions for form **`{{formtype.name}}`** targeting **`{{targetservice.name}}`** returned `PERMANENT_DATA_ERROR` (`<service>-mappings.json` missing required field or invalid syntax).
    * **Note:** These records are isolated in DynamoDB (`status = "FAILED_PERMANENT"`) so they do not block the stream shard.
    * **Action:** Inspect `<service>-mappings.json` for form `{{formtype.name}}`, fix the mapping, and replay the affected records via `status = "DR_RETRY"`.

    ${local.prod_notify_p2}
  EOT

  tags = concat(local.common_tags, [
    "component:stream-processor",
    "severity:p2",
    "tag_service_now_assigned_group:SUPPORT-AEM"
  ])
}

# -----------------------------------------------------------------------------
# 5. [P1] Platform Config or SES Paused Block Alert (PLATFORM_CONFIG_OR_PAUSED)
# -----------------------------------------------------------------------------
resource "datadog_monitor" "emf_platform_config_block_prod" {
  name               = "[3032][PROD][P1][EMF] Platform Config Block or SES Sending Paused on {{targetservice.name}}"
  type               = "query alert"
  query              = "sum(last_5m):sum:NBC.DigitalContent.Forms.PlatformConfigBlock{bnc_applicationid:3032} by {env,targetservice}.as_count() >= 1"
  notify_no_data     = false
  include_tags       = true

  monitor_thresholds {
    critical = 0
  }

  message = <<-EOT
    ## 🚨 [P1] Platform Config Block or SES Paused (`PLATFORM_CONFIG_OR_PAUSED`)
    Downstream service **`{{targetservice.name}}`** in **`{{env.name}}`** returned a platform configuration block (e.g., SES `SendingPausedException`, `MailFromDomainNotVerifiedException`, CloudGuard `403/407`, or post-refresh `401`).
    * **Note:** Records are kept as `RETRYABLE_FAILURE` (never dropped as Poison Pills).
    * **Action:** Verify Central SES (`6400`), CloudGuard proxy allowlist, and Vault/IdP credentials (`client_secret_basic` or `private_key_jwt`).

    ${local.prod_notify_p1}
  EOT

  tags = concat(local.common_tags, [
    "component:stream-processor",
    "severity:p1",
    "tag_service_now_assigned_group:SUPPORT-AEM"
  ])
}

# -----------------------------------------------------------------------------
# 6. [P2] Corporate Vault Fallback to KMS Activated Alert (VaultFallbackActivated)
# -----------------------------------------------------------------------------
resource "datadog_monitor" "emf_vault_fallback_activated_prod" {
  name               = "[3032][PROD][P2][VAULT] Corporate Vault Unreachable — KMS plaintext_wo Fallback Activated"
  type               = "query alert"
  query              = "sum(last_5m):sum:NBC.DigitalContent.Forms.VaultFallbackActivated{bnc_applicationid:3032} by {env}.as_count() >= 1"
  notify_no_data     = false
  include_tags       = true

  monitor_thresholds {
    critical = 0
  }

  message = <<-EOT
    ## ⚠️ [P2] Corporate HashiCorp Vault Fallback Activated (`VaultFallbackActivated`)
    Lambda functions in **`{{env.name}}`** timed out (`> 1.5s`) reaching corporate Vault (`vault.bngf.local`) and automatically switched to Plane 2 (`KMS plaintext_wo` fallback).
    * **Action:** Check corporate Vault health and verify `rotated_at` freshness of `encrypted_secrets.json`.

    ${local.prod_notify_p2}
  EOT

  tags = concat(local.common_tags, [
    "component:secret-provider",
    "severity:p2",
    "tag_service_now_assigned_group:SUPPORT-AEM"
  ])
}
