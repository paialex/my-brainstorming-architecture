# 03 — Terraform Infrastructure Blueprints (`AppID 3032`)

> **Scope:** Complete, copy-pasteable Terraform HCL code for the **Pure Module (`terraform/modules/api/`)**, the **Deployable Wrapper (`terraform/04-api/`)**, and the **Mock Ingress Lambda (`submits-handler`)**.  
> **Terraform Version:** `1.14.8` (Pinned) | **AWS Provider:** `~> 6.0`

---

## 1. Pure Reusable Module: `terraform/modules/api/`

### 1.1 `terraform/modules/api/variables.tf`

```hcl
variable "name_prefix" {
  description = "Prefix for resources (e.g. digitalcontent-development-api)"
  type        = string
}

variable "stage" {
  description = "Deployment stage: development, staging, production, production-dr"
  type        = string
}

variable "lambda_invoke_arn" {
  description = "Invocation ARN of the submits-handler Lambda"
  type        = string
}

variable "lambda_function_name" {
  description = "Name of the submits-handler Lambda for permission grants"
  type        = string
}

variable "domain_name" {
  description = "Internal FQDN for the custom domain (e.g. apis-development.3032.npr.aws.bngf.local)"
  type        = string
}

variable "acm_certificate_arn" {
  description = "ARN of the ACM certificate issued by NBC Internal PKI"
  type        = string
}

variable "truststore_s3_bucket" {
  description = "Name of the S3 bucket holding truststore.pem"
  type        = string
}

variable "truststore_s3_key" {
  description = "S3 key for the truststore file (default: truststore.pem)"
  type        = string
  default     = "truststore.pem"
}

variable "truststore_s3_version" {
  description = "Pinned S3 object version ID for truststore.pem"
  type        = string
}

variable "cors_allowed_origins" {
  description = "List of allowed CORS origins"
  type        = list(string)
  default = [
    "https://www.nbc.ca",
    "https://nbc.ca",
    "https://stage.nbc.ca",
    "https://dev.nbc.ca"
  ]
}

variable "throttling_rate_limit" {
  description = "Rate limit in requests per second (Profile B: 20 RPS)"
  type        = number
  default     = 20
}

variable "throttling_burst_limit" {
  description = "Burst limit in requests (Profile B: 30 burst)"
  type        = number
  default     = 30
}

variable "log_retention_days" {
  description = "CloudWatch log retention in days (14 for npr, 30 for prd)"
  type        = number
  default     = 14
}

variable "tags" {
  description = "Standard NBC tags from module 'tags'"
  type        = map(string)
}
```

---

### 1.2 `terraform/modules/api/main.tf`

```hcl
# -----------------------------------------------------------------------------
# 1. CloudWatch Log Group for Access Logs
# -----------------------------------------------------------------------------
resource "aws_cloudwatch_log_group" "api_logs" {
  name              = "/aws/apigateway/${var.name_prefix}"
  retention_in_days = var.log_retention_days
  tags              = var.tags
}

# -----------------------------------------------------------------------------
# 2. API Gateway HTTP API v2 Resource
# -----------------------------------------------------------------------------
resource "aws_apigatewayv2_api" "http_api" {
  name          = var.name_prefix
  protocol_type = "HTTP"
  description   = "AppID 3032 Form Ingress API with 2-Hop mTLS"

  # CRITICAL: Prevent direct internet bypass of Akamai WAF
  disable_execute_api_endpoint = true

  cors_configuration {
    allow_origins = var.cors_allowed_origins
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

  tags = var.tags
}

# -----------------------------------------------------------------------------
# 3. Custom Domain with Mutual TLS (mTLS)
# -----------------------------------------------------------------------------
resource "aws_apigatewayv2_domain_name" "custom_domain" {
  domain_name = var.domain_name

  domain_name_configuration {
    certificate_arn = var.acm_certificate_arn
    endpoint_type   = "REGIONAL"
    security_policy = "TLS_1_2"
  }

  mutual_tls_authentication {
    truststore_uri     = "s3://${var.truststore_s3_bucket}/${var.truststore_s3_key}"
    truststore_version = var.truststore_s3_version
  }

  tags = var.tags
}

# -----------------------------------------------------------------------------
# 4. API Stage ($default with auto-deploy & Profile B Throttling)
# -----------------------------------------------------------------------------
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http_api.id
  name        = "$default"
  auto_deploy = true

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api_logs.arn
    format = jsonencode({
      requestId               = "$context.requestId"
      ip                      = "$context.identity.sourceIp"
      requestTime             = "$context.requestTime"
      httpMethod              = "$context.httpMethod"
      routeKey                = "$context.routeKey"
      status                  = "$context.status"
      protocol                = "$context.protocol"
      responseLength          = "$context.responseLength"
      integrationLatency      = "$context.integrationLatency"
      mtlsSubjectDN           = "$context.authentication.clientCert.subjectDN"
      mtlsIssuerDN            = "$context.authentication.clientCert.issuerDN"
    })
  }

  default_route_settings {
    detailed_metrics_enabled = true
    throttling_rate_limit    = var.throttling_rate_limit
    throttling_burst_limit   = var.throttling_burst_limit
  }

  tags = var.tags
}

# -----------------------------------------------------------------------------
# 5. API Mapping (Custom Domain -> $default Stage)
# -----------------------------------------------------------------------------
resource "aws_apigatewayv2_api_mapping" "mapping" {
  api_id      = aws_apigatewayv2_api.http_api.id
  domain_name = aws_apigatewayv2_domain_name.custom_domain.id
  stage       = aws_apigatewayv2_stage.default.id
}

# -----------------------------------------------------------------------------
# 6. Lambda Integration (AWS_PROXY Payload Format 2.0)
# -----------------------------------------------------------------------------
resource "aws_apigatewayv2_integration" "lambda_integration" {
  api_id                 = aws_apigatewayv2_api.http_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = var.lambda_invoke_arn
  integration_method     = "POST"
  payload_format_version = "2.0"
  timeout_milliseconds   = 15000
}

# -----------------------------------------------------------------------------
# 7. Explicit Routes
# -----------------------------------------------------------------------------
resource "aws_apigatewayv2_route" "post_submits" {
  api_id    = aws_apigatewayv2_api.http_api.id
  route_key = "POST /submits"
  target    = "integrations/${aws_apigatewayv2_integration.lambda_integration.id}"
}

resource "aws_apigatewayv2_route" "post_forms_submit" {
  api_id    = aws_apigatewayv2_api.http_api.id
  route_key = "POST /forms/submit"
  target    = "integrations/${aws_apigatewayv2_integration.lambda_integration.id}"
}

resource "aws_apigatewayv2_route" "get_health" {
  api_id    = aws_apigatewayv2_api.http_api.id
  route_key = "GET /health"
  target    = "integrations/${aws_apigatewayv2_integration.lambda_integration.id}"
}

# -----------------------------------------------------------------------------
# 8. Lambda Permission for API Gateway Ingress
# -----------------------------------------------------------------------------
resource "aws_lambda_permission" "apigw_invoke" {
  statement_id  = "AllowExecutionFromAPIGatewayHTTP"
  action        = "lambda:InvokeFunction"
  function_name = var.lambda_function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http_api.execution_arn}/*/*"
}
```

---

### 1.3 `terraform/modules/api/outputs.tf`

```hcl
output "api_id" {
  description = "The ID of the HTTP API"
  value       = aws_apigatewayv2_api.http_api.id
}

output "api_endpoint" {
  description = "Default API endpoint (disabled by default)"
  value       = aws_apigatewayv2_api.http_api.api_endpoint
}

output "custom_domain_name" {
  description = "Custom domain name"
  value       = aws_apigatewayv2_domain_name.custom_domain.domain_name
}

output "target_domain_name" {
  description = "The target domain name to point Route 53 alias to"
  value       = aws_apigatewayv2_domain_name.custom_domain.domain_name_configuration[0].target_domain_name
}

output "target_hosted_zone_id" {
  description = "Hosted zone ID for Route 53 alias"
  value       = aws_apigatewayv2_domain_name.custom_domain.domain_name_configuration[0].hosted_zone_id
}
```

---

## 2. Deployable Wrapper Stack: `terraform/04-api/non_production/development/`

### 2.1 `locals.tf`
```hcl
locals {
  stage       = "development"
  environment = "non_production"
  account_id  = "205785239932"
  region      = "ca-central-1"
  name_prefix = "digitalcontent-${local.stage}-api"

  domain_name = "apis-${local.stage}.3032.npr.aws.bngf.local"
  r53_zone_name = "3032.npr.aws.bngf.local"

  # S3 Truststore
  truststore_bucket = "digitalcontent-${local.stage}-3032-mtls-truststore"
  truststore_key    = "truststore.pem"
}
```

### 2.2 `main.tf`
```hcl
# Read tags
module "tags" {
  source      = "../../../modules/tags"
  environment = local.environment
  stage       = local.stage
  component   = "api"
}

# Read Lambda outputs from 03-compute
data "terraform_remote_state" "compute" {
  backend = "remote"
  config = {
    organization = "bnc-prod"
    workspaces = {
      name = "digitalcontent-infra-npr-compute-${local.stage}"
    }
  }
}

# Look up S3 Truststore Object Version
data "aws_s3_object" "truststore" {
  bucket = local.truststore_bucket
  key    = local.truststore_key
}

# Provision ACM Certificate via Landing Zone 2 Automation Module
module "acm_certificate" {
  source  = "tfe.bngf.local/bnc-prod/acm-certificate-automation/aws"
  version = "4.3.1"

  domain_name               = local.domain_name
  subject_alternative_names = ["informational-${local.stage}.apis.nbc.ca"]
  ca_bundle_name            = "BNC_NBC_TLS_CA1_RSA_G2"
  key_algorithm             = "RSA_2048"

  tags = module.tags.lz2_tags
}

# Look up Pre-existing Route 53 Private Hosted Zone (managed centrally by Core Network)
data "aws_route53_zone" "private_zone" {
  name         = local.r53_zone_name
  private_zone = true
}

# Deploy API Gateway HTTP API v2 Module
module "api" {
  source = "../../../modules/api"

  name_prefix           = local.name_prefix
  stage                 = local.stage
  lambda_invoke_arn     = data.terraform_remote_state.compute.outputs.submits_handler_invoke_arn
  lambda_function_name  = data.terraform_remote_state.compute.outputs.submits_handler_name
  domain_name           = local.domain_name
  acm_certificate_arn   = module.acm_certificate.certificate_arn
  truststore_s3_bucket  = local.truststore_bucket
  truststore_s3_key     = local.truststore_key
  truststore_s3_version = data.aws_s3_object.truststore.version_id

  throttling_rate_limit  = 20
  throttling_burst_limit = 30
  log_retention_days     = 14
  tags                   = module.tags.lz2_tags
}

# Create Route 53 Alias Record
resource "aws_route53_record" "api_alias" {
  zone_id = data.aws_route53_zone.private_zone.zone_id
  name    = local.domain_name
  type    = "A"

  alias {
    name                   = module.api.target_domain_name
    zone_id                = module.api.target_hosted_zone_id
    evaluate_target_health = true
  }
}
```

---

## 3. Mock Ingress Lambda: `terraform/03-compute/` Setup

In `terraform/03-compute/src/submits_handler/handler.py`, use the code specified in **`specs/01-NETWORKING-AND-INGRESS-SPEC.md §5.2`**.

In `terraform/03-compute/non_production/development/main.tf`:
```hcl
data "archive_file" "submits_handler_zip" {
  type        = "zip"
  source_file = "${path.module}/../../src/submits_handler/handler.py"
  output_path = "${path.module}/build/submits-handler.zip"
}

module "submits_handler_lambda" {
  source  = "tfe.bngf.local/bnc-prod/lambda/aws"
  version = "10.1.0"

  function_name = "digitalcontent-${local.stage}-compute-submits-handler"
  runtime       = "python3.14"
  architectures = ["arm64"]
  handler       = "handler.lambda_handler"
  memory_size   = 256
  timeout       = 15

  reserved_concurrent_executions = 30

  vpc_config = {
    subnet_ids         = ["subnet-05cd45adcd7d3906b", "subnet-06e87b90d76de279b", "subnet-06c832a339ca907c1"]
    security_group_ids = ["sg-0118e1bfde17a0179"] # digitalcontent-3032-sgr-npr-lambda
  }

  environment_variables = {
    STAGE   = local.stage
    APP_ID  = "3032"
  }

  tags = module.tags.lz2_tags
}
```
