# NBC Digital Content Form Submission & Delivery Platform (APP3032)

Master architecture repository, executive presentation deck, interactive system diagrams, and detailed technical specifications for the National Bank of Canada (`AppID 3032`).

> **Guardrail Notice:** This repository is strictly for system design, brainstorming, Well-Architected review, and architectural blueprinting. No mutating live AWS operations. See [AGENTS.md](AGENTS.md).

---

## 🚀 Quick Access

- 🖥️ **[Interactive Architecture Presentation Deck](presentation/nbc-architecture-slides.html)** — 12-slide executive HTML deck (Frontend AEM + Backend AWS + Live Demo + DR) with light theme, minimalist layout, embedded Archify diagrams, and fullscreen controls (`F` key).
- 🎙️ **[Comprehensive Speaker Presentation Script](presentation/SPEAKER_SCRIPT.md)** — Detailed English spoken script matching every slide topic-by-topic.
- 📐 **[Master Architecture Specification](ARCHITECTURE.md)** — Full technical blueprint: resource inventories, IAM roles, DynamoDB schemas, ESM filters, and FinOps scorecard.
- 🗺️ **[End-to-End Delivery Roadmap](ROADMAP.md)** — Trackable 5-phase to-do list from immediate team demo prep through production DR, Law 25 sign-off, and remaining specs.
- 🔐 **[Submits Handler Agent Spec](specs/submits-handler-spec.md)** — Detailed ingress specification (`forms_registry.json` `entities` lookup, mock Vault & reCAPTCHA demo mode, full caller metadata, UUIDv7, DynamoDB write).
- 🗄️ **[DynamoDB Submits Table Spec](specs/dynamodb-submits-table-spec.md)** — `form-submits` Terraform blueprint (`02-storage/dynamodb_submits.tf`), Zero-GSI FinOps rationale (~100/day, ~1k–2k/mo), Global Table DR, and full item lifecycle.
- ⚡ **[Stream Processor & ESM Spec](specs/stream-processor-and-esm-spec.md)** — `$0` DynamoDB Stream ESM filters (`batch_size=2`, `pf=5`, `max_age=1h`), `ConsistentRead` per-service idempotency, parallel fan-out, and consolidated `UpdateItem`.
- 📬 **[SQS Stream DLQ Spec](specs/sqs-stream-dlq-spec.md)** — `stream-dlq` placement in `02-storage`, `DDBStreamBatchInfo` vs 30-day DynamoDB replay model, P2 alarms, and operator replay runbook.
- 🧩 **[S3 Storage Service Agent Spec](specs/s3-storage-service-spec.md)** — Complete implementation specification for `s3_storage` (Lambda adapter, `s3-storage-mappings.json`, S3 Metadata Journal Table, Conditional Writes, Bidirectional CRR).

---

## 📊 Interactive Diagrams (`presentation/diagrams/`)

| Diagram | Focus Area | File |
|---|---|---|
| **01. End-to-End Flow** | Edge DNS routing, Ingress Gateway, DynamoDB Global Table, Streams, Unified Auth, Downstream Fan-out | [01-high-level-architecture.html](presentation/diagrams/01-high-level-architecture.html) |
| **02. Submits Handler** | Ingress validation sequence, `forms_registry.json`, reCAPTCHA score check, UUIDv7 generation, metadata enrichment | [02-submits-handler-validation-flow.html](presentation/diagrams/02-submits-handler-validation-flow.html) |
| **03. Service Mapping & ESM** | Redirect Lambda (`stream-processor`), `<service>-mappings.json`, regex pre-flight check, $0 ESM stream filter | [03-service-mapping-and-validation-flow.html](presentation/diagrams/03-service-mapping-and-validation-flow.html) |
| **04. Disaster Recovery** | Active-Standby Canada/Ireland, Route 53 health failover, Global Tables & S3 CRR, controlled Step Function failback | [04-dr-failover-and-failback.html](presentation/diagrams/04-dr-failover-and-failback.html) |

---

## 📂 Repository Layout

```text
.
├── AGENTS.md                         # Workspace Rules & Architectural Guardrails
├── ARCHITECTURE.md                   # Master Technical Architecture Blueprint (AppID 3032)
├── README.md                         # Project Overview & Entry Points
├── ROADMAP.md                        # End-to-End 5-Phase To-Do List (Demo -> Prod)
├── specs/
│   ├── submits-handler-spec.md          # Agent-Ready Spec for submits-handler & forms_registry.json
│   ├── dynamodb-submits-table-spec.md   # Agent-Ready Spec for DynamoDB form-submits Table & Global Table
│   ├── stream-processor-and-esm-spec.md # Agent-Ready Spec for stream-processor & DynamoDB ESM
│   ├── sqs-stream-dlq-spec.md           # Agent-Ready Spec for SQS stream-dlq (02-storage) & Replay
│   └── s3-storage-service-spec.md       # Agent-Ready Implementation Spec for S3 Storage Service
└── presentation/
    ├── nbc-architecture-slides.html  # 12-Slide Presentation Deck (Frontend, Backend, Live Demo, DR)
    ├── SPEAKER_SCRIPT.md              # Complete Presentation Script (Spoken Narrative)
    └── diagrams/                      # Standalone Interactive Archify HTML Diagrams
        ├── 01-high-level-architecture.html
        ├── 02-submits-handler-validation-flow.html
        ├── 03-service-mapping-and-validation-flow.html
        └── 04-dr-failover-and-failback.html
```
