# Networking, Route 53, mTLS & Ingress Specification Package (`AppID 3032`)

> **Repository Target:** `NBC-Digital-Portal/digitalcontent-aws-infrastructure`  
> **Application ID:** `3032` (`digitalcontent`)  
> **Components Covered:** Networking, ACM Certificates, Route 53 Private DNS, API Gateway HTTP API v2 with mTLS, and Mock Ingress Lambda (`submits-handler` returning Hello World).

---

## 🎯 Purpose of This Package

This directory (`specs/`) contains the complete, implementation-ready technical specifications, Terraform infrastructure blueprints, certificate runbooks, and a rigorous validation checklist for the **Networking and Ingress Layer** of Application `3032`.

It takes the architecture from the visitor's browser and Akamai WAF down to a private, VPC-resident Lambda function returning a Hello World response over mutual TLS (mTLS).

---

## 📁 Package Structure

| File | Description | Target Audience |
|---|---|---|
| **[`01-NETWORKING-AND-INGRESS-SPEC.md`](./01-NETWORKING-AND-INGRESS-SPEC.md)** | Full architectural specification for Route 53, ACM, S3 Truststore, API Gateway HTTP API v2, CORS, Profile B Throttling, and Mock Lambda. | System Architects & Terraform Engineers |
| **[`02-CERTIFICATES-AND-MTLS-RUNBOOK.md`](./02-CERTIFICATES-AND-MTLS-RUNBOOK.md)** | Step-by-step certificate deployment guide: PKI chain, ACM import, S3 `truststore.pem` version pinning, and client cert generation. | PKI Admins & Security Engineers |
| **[`03-TERRAFORM-BLUEPRINTS.md`](./03-TERRAFORM-BLUEPRINTS.md)** | Production-grade Terraform code: `terraform/modules/api/`, deployable wrapper `terraform/04-api/`, and mock Lambda. | DevOps / Platform Engineers |
| **[`04-TESTING-CHECKLIST-AND-VALIDATION-GUIDE.md`](./04-TESTING-CHECKLIST-AND-VALIDATION-GUIDE.md)** | **Automated & Manual Validation Checklist**: Exact curl commands, test suites, status code verifications, and pass/fail criteria to be handed to a validation agent. | QA Engineers & Autonomous Validation Agents |

---

## 🚀 Implementation Stages & Flow

```mermaid
flowchart LR
    Step1["1. Deploy Certificates\n& S3 Truststore\n(ACM + S3)"] --> Step2["2. Provision Route 53\nPrivate Hosted Zone\n(apis*.3032.*.aws.bngf.local)"]
    Step2 --> Step3["3. Deploy Mock Lambda\n(submits-handler Hello World\nPython 3.14 / arm64 in VPC)"]
    Step3 --> Step4["4. Provision API Gateway\nHTTP API v2 (04-api)\n(mTLS Custom Domain + CORS)"]
    Step4 --> Step5["5. Execute Validation\nChecklist (Spec 04)\n(Valid mTLS, Invalid Cert, 403, 429)"]
```
