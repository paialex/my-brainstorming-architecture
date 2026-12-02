# Product Catalog Integration - Architecture & Requirements Specification

> **Document Purpose:** Structured technical transcript of desired architecture and requirements for Product Catalog integration between **EBX**, **AWS**, **Akamai**, and **AEM as a Cloud Service (AEMaaCS)**. Intended as input for Jira backlog matching and gap analysis (identifying existing coverage vs. missing stories/tickets).

---

## 1. High-Level System Overview

The solution integrates an upstream **EBX** product catalog with **AEM as a Cloud Service** (consumer) through an **AWS-managed middleware layer** fronted by **Akamai**.

```text
[EBX Product Catalog (REST API)]
        ▲
        │ (Scheduled sync via Cron / Scheduler)
[AWS Lambda: Populator] ──▶ [AWS Lambda: EBX REST Client]
        │
        ▼ (Writes JSON product payloads)
[Amazon DynamoDB Table]
        ▲
        │ (Queries cached product JSONs)
[AWS Lambda: Product Catalog Handler]
        ▲
        │ (POST /catalog with product parameters in body)
[Amazon API Gateway]
        ▲
        │ (Route 53 + Akamai: informational.api.nbc.ca/catalog)
[AEM as a Cloud Service (Author & Publish)]
   ├── OSGi Service (S2S HTTP POST client + in-memory Java cache)
   └── AEM Components (backend token replacement -> Dispatcher -> Akamai)
```

- **Data Ingestion Flow (Async / Scheduled):** A scheduled trigger invokes a **DynamoDB Populator Lambda**, which calls an **EBX REST Client Lambda** to fetch product JSON payloads across categories from the **EBX Catalog REST API** and persists them into **DynamoDB**.
- **Data Consumption Flow (Sync / Request-Response):** An **AEMaaCS OSGi Service** sends server-to-server `POST` requests to `informational.api.nbc.ca/catalog` (routed via Akamai and Route 53 to AWS API Gateway -> Product Catalog Handler Lambda -> DynamoDB) passing product selection parameters in the request body. AEM treats the endpoint purely as a product-data API backed by DynamoDB, caches the responses in Java memory, and serves individual products by product code to AEM components.

---

## 2. Already Implemented (Baseline / Existing Components)

The following AWS components are **already implemented** and should be treated as existing baseline:

1. **EBX REST Client Lambda:** Lambda function capable of communicating via REST API with the EBX catalog, accepting parameters, and returning product payloads.
2. **DynamoDB Table:** Table provisioned to store all cached product JSON payloads across categories.
3. **DynamoDB Populator Lambda + Scheduler:** Scheduled populator job that triggers periodic ingestion into DynamoDB (exact production refresh frequency is still TBD).

---

## 3. Target Requirements (For Jira Story Matching & Gap Analysis)

### 3.1 AWS Backend & API Layer

- **REQ-AWS-01 - Product Catalog Handler Lambda & API Gateway Integration:**
  - Create a **Product Catalog Handler Lambda** attached to **Amazon API Gateway** on path `/catalog` supporting HTTP `POST`.
  - Accept product query parameters in the `POST` request body (e.g., specifying one or more products such as Credit Card 1, 2, 3, 4).
  - Perform minimal input validation, query the **DynamoDB** table, and return the matching product JSON data.
- **REQ-AWS-02 - Server-to-Server (S2S) Security Configuration:**
  - Configure secure server-to-server communication between AEMaaCS Java backend services and the AWS API endpoint (including certificate exchange / TLS or mTLS setup and related authentication/trust configuration).

### 3.2 Networking, Custom Domain & Edge Routing

- **REQ-NET-01 - Akamai & Custom Domain Exposure:**
  - Route the `/catalog` endpoint through **Akamai** under the custom domain: `https://informational.api.nbc.ca/catalog`.
- **REQ-NET-02 - Route 53 & End-to-End Network Configuration:**
  - Configure **Amazon Route 53** and **Akamai** networking rules to route traffic reliably to API Gateway, ensuring compatibility with Disaster Recovery (DR) failover routing.

### 3.3 Disaster Recovery (DR) & Failover

- **REQ-DR-01 - Multi-Region DR & Failover Validation:**
  - Dedicated story/stories to define, implement, and verify DR failover behavior across regions.
- **REQ-DR-02 - DynamoDB Cross-Region Replication Strategy:**
  - Evaluate and decide whether to use **DynamoDB Global Tables** (noted as a strong candidate because consumer access is read-only) or an alternative population mechanism for the DR region.
- **REQ-DR-03 - Active/Passive Lambda Behavior During Normal Operation & Failover:**
  - In the standby/inactive region, Populator Lambdas must remain idle/inactive and perform no fetches.
  - Upon failover to the DR region, the secondary region's Lambdas must activate and resume fetching/populating product data.

### 3.4 AEM as a Cloud Service - Core OSGi Service & In-Memory Caching

- **REQ-AEM-01 - OSGi Catalog Client Service:**
  - Implement an **OSGi service** (not a Sling Model) in AEM Java code that invokes `POST /catalog` with required body parameters to fetch product data.
- **REQ-AEM-02 - In-Memory Java Caching (Author & Publish):**
  - Cache fetched product catalog data in **Java memory** inside the OSGi service on both **Author** and **Publish** instances so page refreshes do not trigger outbound API calls on every request.
- **REQ-AEM-03 - Configurable TTL & Automatic Cache Refresh (v1):**
  - Implement time-based cache expiration and automatic refresh (v1 baseline example: 30-minute TTL, after which the service re-calls the API to refresh all cached products).
  - The TTL / refresh interval must be configurable via **OSGi configuration**.
- **REQ-AEM-04 - Programmatic / API Cache Invalidation Triggers:**
  - Provide API endpoints or triggers to explicitly invalidate the AEM in-memory product cache on demand.
- **REQ-AEM-05 - Single-Product Lookup Interface for Components:**
  - Expose a method on the OSGi service allowing AEM components to fetch a **single product** and all of its available properties from the in-memory cache by **`productCode`**.

### 3.5 AEM Components & Backend Token Replacement

All components below consume product data via the OSGi service and resolve tokens on the backend:

- **REQ-COMP-01 - `Product Highlight` Component:**
  - Add a `productCode` field to the component dialog.
  - Fetch product data from the OSGi service, map product fields, and expose them via the token replacement mechanism so tokens are resolved in the rendered output.
- **REQ-COMP-02 - `Product Tile` Component:**
  - Reference a specific product via a **Content Fragment**, dynamically resolve product attributes using tokens, and render the values in the component.
- **REQ-COMP-03 - `Text` Component:**
  - Add a `productId` / `productCode` field to the component dialog.
  - Support resolving and rendering any product tokens embedded in the text content (same pattern as `Product Highlight`).
- **REQ-COMP-04 - `Content Tile` Component:**
  - Support the same product code/ID dialog binding and token replacement behavior as the components above *(exact component name noted as `Content Tile` - verify exact name in codebase)*.

### 3.6 Proof of Concept (POC) Workstreams

The following items are explicitly scoped as **POCs** to explore and validate technical approaches before full implementation:

- **REQ-POC-01 - Multi-Product Data Source / Product Groups (e.g., for `Table` Component):**
  - **Problem:** Components such as `Table` need to render data from multiple products simultaneously, so selecting a single `productCode` in the dialog is insufficient.
  - **Scope to Explore:**
    - Introduce a **Product Group / Data Source** entity (configured via config file/OSGi config for v1, or via a UI) containing an ordered array of `productCode` values (supporting 1 to 100+ products) and assigned its own unique ID or name.
    - Allow supported components (e.g., `Table`) to choose in their dialog between binding a **single product** or a **Data Source**.
    - Define an updated token syntax for multi-product components (e.g., positional suffixes/identifiers like `product1`, `product2`, `product3` whose order corresponds to the order of product codes in the Data Source array).
    - **Cache Synchronization:** Ensure the Product Group / Data Source is cached and stays strictly synchronized when underlying individual product cache entries refresh (e.g., by referencing cached individual product entries directly and/or maintaining a synchronized group cache).
- **REQ-POC-02 - AEM Cache Population & Bulk Fetch Optimization:**
  - **Problem:** A site configuration may require 25+ products (or potentially hundreds of lookups), JSON payloads are relatively large, Java processing overhead is non-trivial, and in AEMaaCS **every Author and Publish instance** (across prod and non-prod environments) independently fetches and populates its own local in-memory cache.
  - **Scope to Explore:**
    - Design a more efficient fetching pattern via `/catalog` (e.g., bulk/batch retrieval in a single or minimal number of calls instead of one request per product) to minimize API call volume, payload overhead, and Java processing load across all AEM instances.
- **REQ-POC-03 - Page-Level Cache Invalidation (Dispatcher & Akamai):**
  - **Problem:** Because token replacement runs on the AEM backend, rendered HTML pages cached in **AEM Dispatcher** and **Akamai** contain baked-in product values (e.g., interest rates). When product data updates (e.g., after a 30-minute refresh), cached pages continue serving stale values.
  - **Scope to Explore:**
    - Design a mechanism to detect updated product data and send cache invalidation signals to **AEM Dispatcher** (minimum initial scope) and **Akamai** so affected pages are invalidated, re-rendered from AEM Publish with fresh product data, and re-cached.

---

## 4. Open Items / Explicitly Unspecified Details (TBD)

- **DynamoDB Populator Sync Frequency:** Exact cron/scheduler interval is not yet finalized.
- **DR Storage Choice:** Whether to adopt DynamoDB Global Tables or another cross-region sync pattern is pending DR story investigation.
- **Product Group Authoring UX:** Config-driven (v1) vs. dedicated UI for defining Product Group Data Sources is to be determined in `REQ-POC-01`.
- **Component Naming Verification:** Confirm exact repository name for `Content Tile` (`REQ-COMP-04`).
