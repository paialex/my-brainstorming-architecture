# Day-0 Observability Onboarding Guide (`AppID 3032` — `digitalcontent`)

> **Target Repository:** `NBC-Community/observability-day0-manifests` (owned by `APP7788`)  
> **Generator Engine:** `nbc_digitalretail_observability_day0_gitops==0.11.1` (Python `3.14`)  
> **Source Infrastructure Repo:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure` (`02-storage`, `03-compute`, `04-api`)  
> **Support Group:** `SUPPORT-AEM`  
> **Datadog Organizations:**  
> * Non-Prod (`development`, `staging`): `https://bnc-npr.datadoghq.com`  
> * Prod (`production`, `production_dr`): `https://bnc-pr.datadoghq.com`

---

## 1. Directory Structure in `day0-observability/` (Ready to Copy into `observability-day0-manifests`)

This folder contains the complete, copy-paste-ready package for onboarding Application `3032`:

```text
day0-observability/
├── 01-STEP-BY-STEP-ONBOARDING-GUIDE.md      # You are here: End-to-end onboarding & prerequisite checklist
├── 02-DASHBOARDS-AND-ALERTING-STRATEGY.md   # Recommended Datadog Dashboards, SLOs, and Alert Catalog
└── manifests/
    └── 3032/
        ├── 3032.yaml                        # Main Day-0 GitOps Manifest
        ├── nonprod/
        │   └── custom_monitors.tf           # Custom Terraform monitors for development & staging
        └── prod/
            └── custom_monitors.tf           # Custom Terraform monitors for production & production_dr
```

---

## 2. Step-by-Step Onboarding Checklist

### Step 1: Fix the 6 Mandatory AWS Tags in `digitalcontent-aws-infrastructure` (Prerequisite!)
Before merging the Day-0 PR, ensure `terraform/modules/tags/main.tf` in `digitalcontent-aws-infrastructure` applies all 6 tags required by Day-0's `aws_lambda_tagging_standard` (`v0.7.0`) monitor and `ENV_VALIDATOR` regex (`^(development|staging|production)(_[a-zA-Z0-9]+)?$`):

```hcl
# In digitalcontent-aws-infrastructure/terraform/modules/tags/main.tf
locals {
  account_id = var.environment == "production" ? "624221753672" : "205785239932"

  # CRITICAL FIX (Trap #1): Day-0 ENV_VALIDATOR rejects hyphens ("production-dr").
  # Must convert "production-dr" -> "production_dr" for the `env` tag!
  day0_env = replace(var.stage, "-", "_")

  lz2_tags = {
    bnc_exposure         = "private"
    bnc_applicationid    = "3032"
    bnc_email_support    = "SupportAEM@bnc.ca"
    bnc_support          = "WebInfo Support"
    bnc_support_group    = "SUPPORT-AEM"      # Mandatory Day-0 tag #6
    bnc_name             = "digitalcontent"   # Mandatory Day-0 tag #5 (overridden per-Lambda by LZ2 module)
    bnc_owner            = "Michael Sarkissian"
    bnc_projectjira      = "REF"
    bnc_account_substage = "com"
    service              = "digitalcontent"   # Mandatory Day-0 tag #1
    version              = "1.0.0"            # Mandatory Day-0 tag #3 (semver)
  }

  env_tags = {
    environment     = var.environment
    stage           = var.stage
    component       = var.component
    bnc_environment = var.environment
    bnc_account     = local.account_id
    env             = local.day0_env          # Mandatory Day-0 tag #2 ("production_dr", NOT "production-dr")
  }
}
```

---

### Step 2: Copy `manifests/3032/` into `NBC-Community/observability-day0-manifests`
1. Clone `NBC-Community/observability-day0-manifests` and create a feature branch:
   ```bash
   git checkout -b feat/3032-digitalcontent-day0-onboarding
   ```
2. Copy the `manifests/3032/` directory from this `day0-observability/` folder into the root `manifests/3032/` folder of `observability-day0-manifests`:
   * `manifests/3032/3032.yaml`
   * `manifests/3032/nonprod/custom_monitors.tf`
   * `manifests/3032/prod/custom_monitors.tf`

> [!WARNING]
> **Critical Rule for `custom_monitors.tf`:**
> Do **NOT** add `terraform { required_providers ... }` or `provider "datadog" {}` blocks inside `manifests/3032/{nonprod,prod}/custom_monitors.tf`! The Day-0 GitOps generator (`nbc_digitalretail_observability_day0_gitops`) automatically generates `providers.tf` into `terraform/3032/{nonprod,prod}/`. Adding duplicate provider blocks will break `terraform validate` in the pipeline.

---

### Step 3: Open PR & Let `pr-ValidateAndGenerate.yaml` Run
1. Commit and push your branch, then open a Pull Request against `main` in `NBC-Community/observability-day0-manifests`.
2. The GitHub Actions workflow **`pr-ValidateAndGenerate.yaml`** will automatically:
   * Validate `manifests/3032/3032.yaml` against `ManifestValidator`.
   * Render the generated Terraform modules into `terraform/3032/nonprod/**` and `terraform/3032/prod/**` and commit them back to your PR branch.
3. The second workflow **`pr-PlanAndApply.yaml`** will run `terraform plan` against both Datadog organizations (`bnc-npr` and `bnc-pr`) using state bucket `7788-prod-CannotBeDeleted-day0-tfstate`.
4. Once merged to `main`, `pr-PlanAndApply.yaml` applies the monitors and automatically writes the generated Datadog API keys into HashiCorp Vault (`vault-aws.prd.bngf.local`):
   * Non-Prod API Key: `secret/data/applications/3032/production/production/provided/7788/nonprod/datadog` (key: `api_key`)
   * Prod API Key: `secret/data/applications/3032/production/production/provided/7788/prod/datadog` (key: `api_key`)

---

### Step 4: How Our CloudWatch EMF Logs vs. Datadog Lambda Extension Work Together
* **Default Recommended Mode (Zero-Overhead CloudWatch Logs Forwarding + EMF):**
  * AWS CloudWatch Logs and CloudWatch EMF metrics (`NBC/DigitalContent/Forms`, `NBC/DigitalContent/Tokens`, `NBC/DigitalContent/Adapters`) are automatically ingested by the bank's AWS-Datadog account integration (`bnc_applicationid:3032`) with **zero memory overhead and zero cold-start penalty** inside our Lambdas!
* **Optional Full APM Mode (Datadog Lambda Extension Layer):**
  * If live distributed APM flamegraphs are desired on `submits-handler` and `stream-processor`, pass the Datadog Lambda layer ARN via `layers = [...]` and set `DD_API_KEY` (from the Vault path above), `DD_SITE = "datadoghq.com"`, `DD_ENV = local.day0_env`, `DD_SERVICE = "digitalcontent"`, `DD_VERSION = "1.0.0"`, and `DD_MERGE_XRAY_TRACES = "false"`.
