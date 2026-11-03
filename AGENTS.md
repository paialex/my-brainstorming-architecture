# AWS Architecture & Brainstorming Workspace Rules

## 🚨 Core Guardrail: Architecture & Brainstorming ONLY (No Deployment)

- **STRICT NON-DEPLOYMENT MODE**: This workspace is exclusively for **brainstorming, system design, cost estimation, Well-Architected reviews, and high-level/detailed AWS architecture diagrams**.
- **NEVER deploy, provision, mutate, or delete live AWS resources**:
  - Do NOT run `cdk deploy`, `terraform apply`, `aws cloudformation deploy`, `sam deploy`, or any mutating AWS CLI commands (`create-*`, `put-*`, `update-*`, `delete-*`).
  - Only read-only operations (such as querying AWS documentation, AWS Well-Architected frameworks, service quotas, and the AWS Pricing API via `aws-study`) are permitted.
  - Infrastructure-as-Code (CDK, CloudFormation, Terraform) may only be generated as **reference blueprints or design artifacts** when explicitly requested during brainstorming.

---

<!-- BEGIN AWS Agent Toolkit rules -->
# AWS Guidance

- Where these AWS rules conflict with the project's own instructions, the
  project's instructions take precedence.
- Prefer the AWS MCP Server (`aws-mcp`, `aws-knowledge-mcp`, `aws-pricing-mcp`)
  for AWS interactions — it provides sandboxed execution, live documentation,
  and pricing lookups.
- Before starting a task, check whether a relevant AWS skill is available in
  `.agents/skills/`. Load the skill (`SKILL.md`) and prefer its guidance over
  general knowledge.
- When uncertain about specific AWS details (API parameters, permissions,
  limits, error codes, pricing dimensions), verify against documentation rather
  than guessing. State uncertainty explicitly if you cannot confirm.
- When working with architecture designs, follow AWS Well-Architected Framework
  principles across all six pillars.
- Do not use em dashes in AWS resource names or descriptions. Use
  hyphens instead.

## Secret Safety

- MUST load the `aws-secrets-manager` skill first for any secret,
  credential, API key, token, or password task. MUST NOT call
  `secretsmanager get-secret-value` or `batch-get-secret-value`, and MUST
  NOT hit the Secrets Manager Agent daemon directly. MUST use
  `{{resolve:secretsmanager:secret-id:SecretString:json-key}}` with
  `asm-exec` so the secret resolves at runtime without entering context.
<!-- END AWS Agent Toolkit rules -->

---

## Well-Architected Brainstorming & Skill Routing

Always evaluate and propose architectures across the **6 AWS Well-Architected Pillars**:
1. **Operational Excellence** — Automate operations, frequent small reversible changes, observability from day one.
2. **Security** — Strong identity foundation (least privilege IAM), traceability, defense-in-depth, encryption in transit & at rest.
3. **Reliability** — Multi-AZ by default, fault isolation, decoupled components (SQS/SNS/EventBridge), automated recovery.
4. **Performance Efficiency** — Managed/serverless services first, right-sized compute/database engines, edge caching (CloudFront/ElastiCache).
5. **Cost Optimization** — Consumption-based pricing, tiered storage (S3 Intelligent-Tiering), Savings Plans/Spot where appropriate, explicit cost trade-offs.
6. **Sustainability** — Managed services, Graviton/ARM compute, high utilization, minimal data movement.

### Installed Skill Routing Table (`.agents/skills/`)

| Brainstorming Topic | Primary Skills to Load |
|---|---|
| **Full Architecture Review / 6 Pillars** | `aws-well-architected-review`, `wafr-facilitator`, `wa-guardrails` |
| **Visual Architecture Roadmaps & Decision Trees** | `wa-builder`, `aws-architecture-diagram` |
| **Startup Architecture & Rapid MVP Design** | `architect-for-startups` |
| **Cloud Migration (7Rs, On-Prem / Cloud-to-AWS)** | `migration-readiness` |
| **Resilience, DR, Multi-Region & Chaos Engineering** | `aws-resilience-lifecycle` |
| **Compute, Containers & Serverless** | `aws-compute`, `aws-containers`, `aws-serverless` |
| **Databases & Storage Selection** | `aws-database`, `aws-storage` |
| **Networking, VPC, CloudFront, Route 53 & WAF** | `aws-networking` |
| **Event-Driven, Messaging & Streaming** | `aws-messaging-and-streaming` |
| **AI/ML & Generative AI (Bedrock / AgentCore)** | `amazon-bedrock`, `aws-ai-ml`, `aws-blocks` |
| **Security, Auth & IAM** | `aws-security`, `aws-iam`, `aws-auth` |
| **Cost Estimation & FinOps** | `aws-billing-and-cost-management` + `aws-pricing-mcp` |
| **Observability & Operations** | `aws-observability` |

---

## Diagramming & Visual Architecture Toolkit

When brainstorming or presenting architectures, use the right visual tool for the stage of discussion:

1. **AWS Official Draw.io Architecture Diagrams (`aws-architecture-diagram` + `drawio` skills + `drawio-mcp`)**
   - Locations: `.agents/skills/aws-architecture-diagram/SKILL.md` (with official `aws4` shape catalogs, VPC/AZ group styles, and production reference `.drawio` templates) and `.agents/skills/drawio/SKILL.md` + `drawio-mcp` (`search_shapes`, `create_diagram`, `get_drawio_reference`)
   - Best for: Native `.drawio` files using official AWS architecture shapes, VPC/AZ/Subnet containers, ELK auto-layout, and one-click opening in `app.diagrams.net`.
2. **Interactive System Maps & Request Traces (`archify` skill)**
   - Location: `.agents/skills/archify/SKILL.md` (and `archify-review`)
   - Best for: Interactive, self-contained HTML system architecture maps, sequence flows, dataflows, and animated request trace paths with strict layout validation.
3. **Python Diagrams + Graphviz (`aws-diagram-mcp`)**
   - MCP Server: `awslabs.aws-diagram-mcp-server`
   - Best for: Quickly compiling high-resolution PNG/SVG AWS architecture diagrams via the Python `diagrams` library and Graphviz (`dot`).
4. **Fast Inline Chat Diagrams (`Mermaid`)**
   - Best for: Rapid iteration in chat responses and markdown artifacts (`flowchart TD/LR`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`).
