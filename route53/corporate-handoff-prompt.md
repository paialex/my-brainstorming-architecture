# Corporate Repository Handoff Prompt - Route 53 & Ingress Setup

Use the prompt below with the AI agent that has access to the corporate AWS infrastructure repository (`NBC-Digital-Portal/digitalcontent-aws-infrastructure` or the relevant catalog repo). Attach relevant Jira ticket details/comments from the Akamai/Network team if available.

---

## Prompt to Copy & Send

```markdown
I need a comprehensive technical handoff of our current AWS networking, Route 53, API Gateway, and Akamai/F5 ingress setup so I can draft an implementation specification for the Route 53 / Custom Domain / DR routing layer for the Product Catalog API (`/catalog`).

Please inspect the repository (Terraform / IaC, configs, scripts, docs) and deployed/known configuration, and produce a structured markdown handoff covering:

1. **Repository & IaC Structure**
   - Exact repository name, Terraform directory/layer structure (e.g., `01-foundation`, `04-api`, or separate repo/stack for Product Catalog).
   - Terraform version, AWS provider setup (including multi-region aliases such as `ca-central-1` / `eu-west-1`), backend/remote state pattern, and any internal/corporate Terraform modules or naming/tagging conventions we must follow.

2. **Existing Route 53 & DNS Setup**
   - List all existing Route 53 Hosted Zones (Public vs. Private, zone names, whether zones are created by us or centrally managed and looked up via `data` sources).
   - Show all existing `aws_route53_record`, `aws_route53_health_check`, failover/routing policies, and DNS query logging configs in Terraform.
   - Confirm what is **already deployed** today vs. what is missing for `/catalog`.

3. **Ingress Topology (Akamai -> F5 -> Route 53 -> API Gateway)**
   - Exact public Akamai hostnames per environment (`dev`, `qa`, `stage`, `prod`, `prod-dr`) - explicitly confirm whether the domain is `informational.apis.nbc.ca` or `informational.api.nbc.ca`.
   - Exact internal/origin hostname(s) that Akamai (and F5 BIG-IP, if in the path) forwards traffic to (e.g., `apis-*.3032.*.aws.bngf.local`).
   - Confirm whether `/catalog` will share the existing API Gateway & Custom Domain with `/submits`, or needs a separate API Gateway / Custom Domain / Route 53 record.
   - API Gateway type (`HTTP API v2` vs `REST API v1`), endpoint type (`REGIONAL` vs `PRIVATE` vs `EDGE`), and `disable_execute_api_endpoint` setting per stage.

4. **TLS, Certificates & mTLS / Security**
   - Existing ACM certificates (domains/SANs, validation method, regions).
   - Existing mTLS setup (S3 truststore bucket/file, client cert issuer - Akamai, F5, or AEMaaCS).
   - Any corporate security requirements (WAF, Route 53 Resolver/Query Logs, CloudWatch Alarms, IAM constraints).

5. **Disaster Recovery (DR) & Health Checks**
   - Current DR architecture between primary (`ca-central-1`) and DR (`eu-west-1`): how failover is triggered today (Route 53 Active-Passive failover + Health Checks, Akamai GTM/origin failover, or manual switch).
   - Whether a health-check endpoint (e.g., `GET /health`) exists on API Gateway.

6. **Product Catalog Existing AWS Resources**
   - List any already-deployed/committed Terraform resources for Product Catalog (DynamoDB table, Populator Lambda, EBX Client Lambda, Catalog Handler Lambda, API Gateway routes) and their exact names/locations.

7. **Relevant Snippets**
   - Include the key existing Terraform snippets for Route 53, ACM, API Gateway Custom Domain, and API mappings (redacting any secrets/tokens).

Keep the output factual, structured, and concise.
```

---

## Optional Jira Context to Attach

- Jira ticket keys, descriptions, and Acceptance Criteria for Route 53 / Networking / DR.
- Comments from the Akamai / Network team confirming:
  - Exact **public hostname** configured
  - Exact **origin hostname** configured
  - **SNI / mTLS certificate** configuration
  - Whether changes were deployed to **Akamai Staging** or **Akamai Production**
