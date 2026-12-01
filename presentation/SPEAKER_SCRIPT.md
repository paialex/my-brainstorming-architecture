# NBC Digital Content Forms (APP3032) — Detailed English Study Script

> **Deck:** [`presentation/nbc-architecture-slides.html`](./nbc-architecture-slides.html) (12 Slides)  
> **Target Delivery Time:** ~20–25 minutes (12–15 minutes walkthrough + 8–10 minutes live demo & Q&A)  
> **How to Practice:** Read each section aloud 3–4 times. Notice the short sentences, clear pauses, and `[ACTION CUES]` in brackets.

---

## Quick Study Guide & Pronunciation Reminders

- **`AEM`** *(say: **A-E-M** — Adobe Experience Manager)*: Always say "Adobe Experience Manager" the first time so nobody confuses **AEM** with **AWS IAM** *(I-A-M)*.
- **`ESM`** *(say: **E-S-M** — Event Source Mapping)*: Spell out the letters **E-S-M** clearly.
- **`UUIDv7`** *(say: **U-U-I-D version 7**)*: Time-ordered unique ID (`nbc-<uuidv7>`).
- **`TTL`** *(say: **T-T-L** — Time to Live)*: 30 days automatic expiration in DynamoDB.
- **`DLQ`** *(say: **D-L-Q** — Dead-Letter Queue)*: Our SQS queue `stream-dlq`.
- **Key Technical Precision Notes (remember these for Q&A):**
  1. **DynamoDB Global Tables is Active-Active** (`ca-central-1` <-> `eu-west-1`). Both regions are writable; our **`$0` ESM filter (`origin_region == aws_region`)** stops duplicate processing.
  2. **SQS `stream-dlq` stores pointer metadata (`DDBStreamBatchInfo`)**, NOT customer PII. The full submission stays in DynamoDB (`PARTIAL_RETRYING`) for replay.
  3. **DynamoDB TTL is 30 days from creation**, giving Operations plenty of time to investigate and replay failed records.
  4. **DynamoDB Stream delivers small batches (`batch_size = 2`)**, and `stream-processor` invokes downstream adapters **in parallel**, then saves all outcomes in **1 consolidated `UpdateItem`**.

---

## Slide 1: Forms Solution Design & Terminology *(~1 min)*
*On screen: `1. Forms Solution Design & Terminology` (`1 / 12`)*  
*Action: `[Start on Slide 1]`*

### Key Phrases to Remember
- *"Welcome everyone — today we'll walk through our solution design for web forms and the submission workflow."*
- *"Frontend means everything inside AEM as a Cloud Service (components, styling, authoring)."*
- *"Backend means everything on AWS (API Gateway, Lambda, DynamoDB, S3, and DR)."*
- *"Our main focus today is a deep dive into the Backend, right after a brief look at the Frontend vision."*

### Spoken Script

> "Hello everyone, and thank you for joining today.
>
> Today I will present our **solution design for web forms** and the **form submission workflow**.
>
> Before we jump into the details, let me align on two simple terms I will use throughout the talk: **Frontend** and **Backend**.
>
> When I say **Frontend**, I mean everything inside **AEM as a Cloud Service** *(Adobe Experience Manager)* — our UI components, styling, and authoring tools.
>
> When I say **Backend**, I mean everything running on **AWS** — our API Gateway, Lambda functions, DynamoDB, S3 Storage, and Disaster Recovery setup.
>
> Our main focus today is a **deep dive into the AWS Backend** and a **live demo**. But first, let's take a brief look at the **Frontend vision** so we see how both sides fit together."

`[Click next slide -> Slide 2]`

---

## Slide 2: Frontend Vision: AEM Form Constructor *(~2 min)*
*On screen: `2. Frontend Vision: AEM Form Constructor` (`2 / 12`)*

### Key Phrases to Remember
- *"Our rule of thumb for business lines: if you can prototype it in Microsoft Forms or Google Forms, we can build it in AEM."*
- *"The AEM constructor follows the NBC Design System and stays simple for webmasters to configure."*
- *"It handles simple form migrations, urgent 2–3 day campaigns (COVID-19, contests, CWB acquisition), and temporary bridges before React."*
- *"Complex React calculators and selectors connect to the exact same AWS backend, without webmaster configuration."*

### Spoken Script

> "Teams often ask us what our **AEM Form Constructor** can and cannot do, and when they should use React instead.
>
> We use a very simple rule to explain the limits to business lines: **if you can build it in Microsoft Forms or Google Forms, we can build it in AEM**.
>
> Inside AEM, we provide a **simple form builder** that strictly follows the **NBC Design System** *(nbc.ca look and feel)* and is **webmaster-friendly** — meaning simple configuration for authors with clean, predictable wiring to our backend.
>
> This gives us three huge wins on the right side of the middle card:
> - First, we can **migrate existing simple forms** cleanly without writing custom code.
> - Second, we can launch **urgent temporary forms in 2 to 3 days** — for real bank needs like **COVID-19 updates**, **contests**, or **CWB acquisition** campaigns.
> - Third, it works as a **temporary bridge**, letting the business collect submissions right away while a larger custom React app is still under development.
>
> And what about **complex custom React apps** — like financial **calculators** or **product selectors** with heavy dynamic logic? Those stay code-driven engineering apps and are **not webmaster-configurable**. However, they connect to the **exact same AWS backend** using the same `POST /submits` envelope.
>
> Now let's dive into that **AWS Backend**."

`[Click next slide -> Slide 3]`

---

## Slide 3: End-to-End Backend Overview *(~1.5 min)*
*On screen: `3. End-to-End Backend Overview` (`3 / 12`)*

### Key Phrases to Remember
- *"Part 1 (Client & Routing): Akamai + Route 53 failover to Ireland + Google reCAPTCHA."*
- *"Part 2 (Ingress & Persistence): API Gateway, `forms_registry.json`, `submission_id` (`UUIDv7`), and fast DynamoDB save (`PENDING`) for `202 Accepted`."*
- *"Part 3 (Async Fan-Out & Auth): DynamoDB Stream, E-S-M filters, `Orchestrator Lambda` (`stream-processor`), retries, failovers, and Unified Auth."*

### Spoken Script

> "Here is the high-level picture of our AWS backend, split into three clear parts.
>
> **Part 1 — Client & Routing:** When a user submits a form, the request includes a **Google reCAPTCHA** token and travels through **Akamai Edge** and **Route 53**. If our primary Canadian region has an outage, Route 53 automatically handles **failover routing to Ireland**. No Lambda function is ever exposed directly to the public internet.
>
> **Part 2 — Ingress & Persistence:** Our goal here is fast ingestion. **API Gateway v2** invokes **`submits-handler`**, which checks **`forms_registry.json`**, generates a sortable **`submission_id`** using **`UUIDv7`**, and writes the record quickly to **DynamoDB** with status **`PENDING`**. That lets us return **`202 Accepted`** to the user right away.
>
> **Part 3 — Async Fan-Out & Auth:** Everything after the DynamoDB write runs **asynchronously in the background**. A **DynamoDB Stream** and zero-cost **E-S-M filters** trigger our **Orchestrator Lambda** (`stream-processor`), which handles parallel delivery to downstream services, retries, failovers, and token leasing through our **Unified Auth Service**."

`[Click next slide -> Slide 4]`

---

## Slide 4: End-to-End Architecture Diagram *(~2 min)*
*On screen: `4. End-to-End Architecture Diagram` (`4 / 12`)*  
*Action: `[Click "Expand Fullscreen" or press F if needed, trace left to right]`*

### Key Phrases to Remember
- *"Let's follow one request from left to right."*
- *"Direct AWS targets like SES and S3 use pure IAM. External APIs like CCM and Salesforce use our Unified Auth Service."*

### Spoken Script

> "Let's trace one request from left to right on this diagram.
>
> On the far left, the **Client Browser** collects a reCAPTCHA score token and sends `POST /submits` to **Akamai**. Akamai passes traffic to **Route 53**, which points to our primary region in **Canada (`ca-central-1`)**, with **Ireland (`eu-west-1`)** standing by for DR.
>
> In Canada, **API Gateway v2** invokes **`submits-handler`**. The handler checks **`forms_registry.json`**, calls **Google `siteverify`** to validate the score, and writes the record into **DynamoDB (`submits`)**.
>
> Right after `PutItem`, **DynamoDB Stream** emits an event. Our **E-S-M filter** discards noise at zero cost and invokes our **Orchestrator Lambda** — `stream-processor`.
>
> On the right, **`stream-processor`** calls the required downstream services: **CCM Service**, **Salesforce CRM**, **SES Service**, and **S3 Storage**.
>
> Notice the authentication boundary: **CCM** *(Okta)* and **Salesforce** *(Salesforce OAuth)* lease tokens through our centralized **Unified Auth Service** and **Auth Token Cache DB**. Meanwhile, native AWS services — **SES** and **S3 Storage** — use pure **IAM roles** inside the VPC."

`[Click next slide -> Slide 5]`

---

## Slide 5: Submits Handler Validation Flow *(~1.5 min)*
*On screen: `5. Submits Handler Validation Flow` (`5 / 12`)*

### Key Phrases to Remember
- *"`submits-handler` is our first Lambda with minimal ingress validation."*
- *"It enforces `forms_registry.json`, optional IP allowlist / field allowlist, and score-based reCAPTCHA."*
- *"We keep invalid junk payloads out of DynamoDB, then generate `submission_id`, attach metadata, save `PENDING`, and return `202`."*

### Spoken Script

> "Now let's zoom into **`submits-handler`**, our first Lambda at the API entrance.
>
> Its job is **minimal, fast ingress validation** so bad traffic never reaches our database. Look at the left card: first, it checks the **64 kilobyte** payload limit and JSON syntax. Next, it matches `submit_type` and `submit_subtype` against **`forms_registry.json`**.
>
> From that registry entry, it applies an optional **IP allowlist**, checks the **field allowlist** *(rejecting unknown or missing fields)*, and runs **score-based reCAPTCHA**. This keeps invalid or bot **junk payloads completely out of DynamoDB**.
>
> Look at the right card: once the request passes validation, **`submits-handler`** generates the **`submission_id`** primary key (`nbc-<uuidv7>`), enriches the item with **metadata** *(like `origin_region`, client IP, and timestamps)*, saves it to **DynamoDB** with status `PENDING` and a 30-day TTL, and immediately returns **`202 Accepted`**."

`[Click next slide -> Slide 6]`

---

## Slide 6: Submits Handler Validation Diagram *(~1 min)*
*On screen: `6. Submits Handler Validation Diagram` (`6 / 12`)*

### Spoken Script

> "This diagram shows the exact step-by-step order inside **`submits-handler`**:
>
> Step 1 parses the 64 KB payload. Step 2 looks up `submit_type` and `submit_subtype` in `forms_registry.json`. Step 3 checks the field allowlist.
>
> Step 4 calls Google `siteverify`, and Step 5 checks the score. Any error here exits cleanly with `400` or `403`.
>
> Steps 6 and 7 generate `nbc-<uuidv7>` and attach metadata. Finally, Step 8 writes to DynamoDB and returns **`202 Accepted`** to the client."

`[Click next slide -> Slide 7]`

---

## Slide 7: Data Contracts: Registry, DynamoDB & Mapping Specs *(~1.5 min)*
*On screen: `7. Data Contracts: Registry, DynamoDB & Mapping Specs` (`7 / 12`)*

### Key Phrases to Remember
- *"Left: what is allowed. Middle: what is saved. Right: a short example of how each service maps fields."*

### Spoken Script

> "Slide 7 shows our three JSON contracts side by side as clean reference examples.
>
> On the **left** is **`forms_registry.json`**. It uses a flat **`entities`** map keyed by `submit_type` plus `submit_subtype`. For example, `contact_us_retail_banking` requires `client_email` and routes to `["ses", "s3_storage"]`. `contact_us_wealth_management` routes to `["ccm", "ses", "salesforce", "s3_storage"]`.
>
> In the **middle** is the **DynamoDB item**. You see the `nbc-<uuidv7>` `submission_id`, `form_id`, `origin_region`, `ttl`, the enriched **`metadata`** block, the clean **`payload`**, and **`services_status`**, which tracks the outcome of each target service.
>
> On the **right** is a short adapter example: **`s3-storage-mappings.json`**. It shows three simple rules for that service: **`field_aliases`** to normalize `client_email` or `user_email` into `email`, **`field_mappings`** to rename fields like `first_name` to `client_first_name`, and **`validation_rules`** to check the email format with regex."

`[Click next slide -> Slide 8]`

---

## Slide 8: Service Mapping & ESM Value *(~1.5 min)*
*On screen: `8. Service Mapping & ESM Value` (`8 / 12`)*

### Key Phrases to Remember
- *"Each downstream service is autonomous and pluggable."*
- *"Through Service Mapping, each service transforms incoming payload data into the exact format it requires."*
- *"Orchestrator Lambda + E-S-M gives us zero-cost filtering, safe retries, and `stream-dlq` isolation."*

### Spoken Script

> "Every downstream service in our architecture is **autonomous and pluggable**. Adding a new destination does not complicate the core pipeline — the **Orchestrator Lambda** (`stream-processor`) simply triggers the target service, and **each service takes care of transforming the incoming payload data into the exact format it requires** through **Service Mapping**.
>
> On the **left card**: different forms may send `client_email`, `user_email`, or `email`. Using its own `<service>-mappings.json` file — like **`s3-storage-mappings.json`** — the S3 service normalizes those aliases to `email`, renames fields, validates regex, writes encrypted JSON with **`If-None-Match: *`** idempotency, and updates **S3 Metadata** for Athena queries.
>
> On the **right card**: our **Orchestrator Lambda & E-S-M (`$0`)** layer handles resilience cleanly:
> - **Zero-cost `$0` filter:** discards update echoes, TTL deletes, and cross-region replicas before Lambda ever runs.
> - **`ConsistentRead` guard:** on retries, `stream-processor` skips services already marked `SENT`, so we never send duplicates.
> - **Small batches & parallel dispatch:** E-S-M delivers small batches (`batch_size = 2`, `max_age = 1h`, `bisect_on_error = true`), while `stream-processor` fans out in parallel and commits all results in **1 `UpdateItem`**.
> - **Error isolation:** permanent validation errors are recorded as `VALIDATION_FAILED`, while transient outages retry 3 times before sending **`DDBStreamBatchInfo`** metadata *(no PII!)* to **`stream-dlq`**."

`[Click next slide -> Slide 9]`

---

## Slide 9: Service Mapping & ESM Diagram *(~1 min)*
*On screen: `9. Service Mapping & ESM Diagram` (`9 / 12`)*

### Spoken Script

> "On this workflow diagram, you can trace all four lanes:
>
> Top lane: **E-S-M Filter (`$0`)** sends `INSERT` or `DR_RETRY` batches into **`stream-processor`**.
>
> Second lane: **`stream-processor`** runs `ConsistentRead`, skips anything already `SENT`, and triggers pending adapters in parallel.
>
> Third lane: each adapter loads its own `<service>-mappings.json` and runs regex validation. If regex fails, it commits `VALIDATION_FAILED` with zero retries. Otherwise it calls S3, SES, CCM, or Salesforce *(with OAuth from the bottom Auth lane)*.
>
> Finally, results commit to DynamoDB in **1 `UpdateItem`**. Only transient errors retry 3 times via `batchItemFailures` before landing in **`stream-dlq`**."

`[Click next slide -> Slide 10]`

---

## Slide 10: Live Demo Walkthrough *(~8 min)*
*On screen: `10. Live Demo Walkthrough (3 Scenarios)` (`10 / 12`)*

### Key Phrases to Remember
- *"Now let's switch to a live demo with three quick scenarios."*
- *"In Demo 1, we see the happy path to SES."*
- *"In Demo 2, we add an urgent promo form in JSON, deploy via GitHub Actions, and see `client_email` normalize to `email` in S3."*
- *"In Demo 3, a custom React Product Picker hits S3 + SES, SES fails safely, and a quick config fix ships it to S3 only."*

### Demo 1 — Spoken Script: Happy Path (HTML Form -> SES)
`[Point to Card 1, then switch to simple HTML form / Bruno -> API Gateway URL]`

> "Now let's run the live demo! Notice Route 53 is not wired yet for dev, so I call our **API Gateway endpoint** directly using **Bruno**.
>
> Here is a simple example HTML form. I fill out the fields and generate a sample JSON payload. Notice this form uses `submit_type` and `submit_subtype` that already exist in **`forms_registry.json`** *(with reCAPTCHA disabled for this test and `target_services: ["ses"]`)*.
>
> I click **Send** in Bruno. Look — we immediately get **`HTTP 202 Accepted`** and our **`nbc-<uuidv7>`** confirmation number.
>
> Now let's open **AWS DynamoDB Console**. Here is our item! You see the clean **`payload`**, the enriched **`metadata`** *(region, timestamp, caller info)*, and **`services_status.ses = SENT`**. Fast, clean, and decoupled."

### Demo 2 — Spoken Script: Urgent Promo + CI/CD + S3 (`client_email` -> `email`)
`[Switch to Slide 10 or Bruno, send new promo payload first]`

> "Now let's test Scenario 2: the **urgent bank promo** I mentioned earlier.
>
> Suppose marketing built a brand-new promo form in AEM with a new `submit_type` and `submit_subtype`. Let's send it in Bruno right now.
>
> Boom — **`HTTP 400 UNKNOWN_FORM`**. Why? Because this combination is not registered in **`forms_registry.json`** yet. That proves our gatekeeper blocks unknown submissions safely.
>
> Let's fix it the declarative way. I open our code repository, add this new entity in **`forms_registry.json`**, set reCAPTCHA rules, and add **`"s3_storage"`** as the target service.
>
> Notice one cool detail in the payload: the form sends **`client_email`**, NOT `email`. Inside **`s3-storage-mappings.json`**, we have an alias rule that maps `client_email` to canonical **`email`** before saving to S3.
>
> I commit and push. **GitHub Actions** runs our validation and deploys the updated Lambda config in about two minutes.
>
> `[Switch back to Bruno after deploy]`
>
> The deployment is green! Let's resend the **exact same request** in Bruno.
>
> Done — **`202 Accepted`**! In **DynamoDB**, status is `COMPLETED`. Now let's open **Amazon S3** -> our archive bucket -> open the saved JSON file. Look inside `data`: **`client_email` was automatically transformed into `email`**, encrypted with KMS, and indexed for Athena via S3 Metadata."

### Demo 3 — Spoken Script: Custom React Product Picker (`S3 + SES` Partial Failure -> Config Fix)
`[Switch to React Product Picker app, then DynamoDB / forms_registry.json]`

> "Finally, Demo 3 shows two things: **frontend reusability** and **partial failure isolation**.
>
> Here is a small custom **React Product Picker** app. When a user picks options and submits, it generates the exact same standard JSON payload and sends it to our AWS `POST /submits` API.
>
> For this entity, we configured **`target_services: ["s3_storage", "ses"]`**. Let's click **Submit**. The user gets **`202 Accepted`** right away.
>
> Now let's open **DynamoDB**. Look at `services_status`:
> - **`s3_storage` is `SENT`** — the user's product choice was safely archived to S3!
> - **`ses` failed** *(for example, missing template configuration or sandbox restriction)*.
>
> Notice the key value here: **S3 did NOT roll back, and S3 will NOT be called again**. Meanwhile, because **`stream-processor`** detected a failure, it kept the record out of `COMPLETED`, logged the error, and emitted metrics for Datadog alerts.
>
> Now suppose we decide this React product picker should only seed data into **S3 Storage** without sending an SES email. We don't touch Python code — we simply remove `"ses"` from **`target_services`** in `forms_registry.json`, deploy, and submit again.
>
> Now DynamoDB shows **`status: COMPLETED`**, and our React picker cleanly seeds every customer selection straight into **S3 Storage**."

`[Return to presentation -> Click next slide -> Slide 11]`

---

## Slide 11: Disaster Recovery Strategy *(~2 min)*
*On screen: `11. Disaster Recovery Strategy` (`11 / 12`)*

### Key Phrases to Remember
- *"First, let's clarify our boundary of responsibility."*
- *"Canada is Primary and Ireland is hot-standby DR with zero Terraform deploy needed during an outage."*
- *"DynamoDB Global Tables is Active-Active; E-S-M `origin_region` filtering prevents double sends."*
- *"Failback is manual and controlled through an AWS Step Function."*

### Spoken Script

> "Let's wrap up with **Disaster Recovery** between **Canada (`ca-central-1`, Primary)** and **Ireland (`eu-west-1`, DR)**.
>
> First, an important point on **ownership**: we are only responsible for the services inside **our AWS architecture** *(API Gateway, Lambdas, DynamoDB, S3, SQS)*. External downstream systems like CCM or Salesforce manage their own availability. If CCM's data center goes down, our platform catches it, retries safely, and holds the record until CCM recovers.
>
> Now look at our three DR cards:
>
> **Card 1 — Active-Standby Preparation:** Everything in Ireland (`eu-west-1`) is **pre-deployed and hot** (`enable_api = true`). No engineer ever has to run `terraform apply` during an outage. **DynamoDB Global Tables** runs **Active-Active bidirectional replication** in under one second, and **S3 Cross-Region Replication** *(CRR)* keeps our S3 archives synchronized. In peacetime, Ireland's **E-S-M filter** discards Canada's records at zero cost so we never process anything twice.
>
> **Card 2 — Automated Failover:** If Canada fails 3 consecutive health checks, **Route 53 DNS** shifts traffic to Ireland automatically. Ireland stamps new submissions with `origin_region = eu-west-1` and processes them immediately. Any stranded Canadian `PENDING` items that replicated to Ireland are promoted to `DR_RETRY` by our DR Reconciler, and `ConsistentRead` + S3 `412` ensure zero duplicates.
>
> **Card 3 — Controlled Step Function Failback:** Coming back to Canada is **manual, not automatic**, to avoid DNS flapping if a region recovers only briefly. Once SRE confirms Canada is stable, an operator starts our **Failback Step Function**. It checks Canada's health **and** verifies **zero replication lag** in DynamoDB and S3 CRR, then switches **Route 53 DNS** back to Canada while Ireland drains any residual requests."

`[Click next slide -> Slide 12]`

---

## Slide 12: Disaster Recovery Diagram & Closing *(~1 min)*
*On screen: `12. Disaster Recovery Diagram` (`12 / 12`)*

### Spoken Script

> "On this final diagram, you can trace all three phases together:
>
> - **Top flow:** peacetime traffic in Canada with bidirectional replication to Ireland.
> - **Middle flow:** automated failover to Ireland and `DR_RETRY` recovery for stranded items.
> - **Bottom flow:** our controlled manual **Step Function failback** returning Route 53 DNS cleanly back to Canada.
>
> Thank you very much for your attention! That covers our solution design and live demo. I am happy to take any questions."

---

## Section 13: Q&A Cheat Sheet (Ready Answers for Likely Questions)

Use these short, confident answers if the team asks questions after the presentation:

### Q1. Why build an AEM Form Constructor instead of building every form in React?
> "Because 80% of our simple data-collection forms do not need custom React code. An AEM form constructor lets authors publish a compliant form with NBC look and feel in **under an hour**, instead of waiting weeks for cross-team UI and backend cycles. And when a team *does* need custom React, it calls the exact same AWS endpoint."

### Q2. What are the limits of AEM forms vs when should we choose React?
> "AEM forms are great for standard fields, validation, and data collection — like Microsoft or Google Forms. If a business need requires complex step-by-step banking calculators, live pricing lookups, or rich interactive state, that should stay in a custom **React** micro-app."

### Q3. Why did you choose DynamoDB instead of PostgreSQL / RDS?
> "Three reasons: sub-10ms serverless scaling with zero connection-pool limits under traffic spikes, built-in **Active-Active Global Tables** across Canada and Ireland, and **DynamoDB Streams** with zero-cost E-S-M filtering and native 30-day TTL."

### Q4. How do you guarantee we never send duplicate emails on retries or DR failover?
> "Two guards work together. First, **`stream-processor`** runs a **`ConsistentRead GetItem`** before calling adapters and skips any service already marked `SENT`. Second, in peacetime Ireland's E-S-M discards `origin_region = ca-central-1` records, and S3 writes use **`If-None-Match: *`** so even a replay returns `412` safely without overwriting."

### Q5. What happens if CCM, SES, or Salesforce is down for several hours?
> "We isolate failures per service. Services that succeed (like S3) stay `SENT` and are never retried. For the failing service, E-S-M retries up to **3 times** (with a **1-hour** max record age so the stream shard never blocks). If it still fails, E-S-M sends a `DDBStreamBatchInfo` notice to **`stream-dlq`** *(SQS)* and triggers a **Datadog P2 alert**, while the full payload stays safe in DynamoDB for up to **30 days** until we trigger replay."

### Q6. Does bad user data (e.g., an invalid email failing regex) go to the DLQ?
> "No. Regex validation failures return **`PERMANENT_DATA_ERROR`**. **`stream-processor`** marks that service **`VALIDATION_FAILED`** in DynamoDB and returns **success** to E-S-M, so we never waste retries and never pollute **`stream-dlq`** with permanent data errors."

### Q7. Why is DR failback manual with a Step Function instead of automatic?
> "To prevent **flapping** during unstable outages. If Canada comes up for two minutes and drops again, automatic failback would bounce live user sessions back and forth. Having an SRE run our Step Function confirms both Canada's health **and** zero DynamoDB / S3 replication lag before switching Route 53 DNS back."

### Q8. How do you handle sensitive user data (PII) and Québec Law 25?
> "First, our **`stream-dlq`** SQS messages store only shard/sequence metadata, never customer PII. Second, S3 objects use **SSE-KMS** encryption and keep all PII inside the encrypted JSON body — never in S3 keys or Iceberg metadata headers. Third, all DynamoDB and S3 records expire automatically after **30 days**, and in production we toggle **`PURGE_PAYLOAD_ON_COMPLETED=true`** so DynamoDB removes `payload` immediately once all downstream deliveries succeed."
