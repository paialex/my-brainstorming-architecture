# Akamai & DNS Edge Verification Utilities

> **Why not `ping`?**
> `ping` (ICMP) is frequently blocked or rate-limited by Akamai Edge servers and corporate firewalls, and a ping response does not validate TLS certificates, Akamai Property Manager activation, or `/catalog` path routing. Use the 3 checks below instead.

Set your target hostname first (for example `informational-dev.apis.nbc.ca` or `informational.apis.nbc.ca`):

```bash
export TARGET_HOST="informational-dev.apis.nbc.ca"
```

---

## Step 1: DNS Resolution Check (`dig`)

Verify the public hostname resolves via an Akamai CNAME chain (`*.edgekey.net`, `*.akamaiedge.net`, or `*.edgesuite.net`):

```bash
dig +noall +answer "$TARGET_HOST"
```

- **Expected (Ready):** CNAME chain pointing to an Akamai edge hostname and returning Akamai Edge A/AAAA records.
- **Not Ready:** `NXDOMAIN` or empty answer (DNS record not created or not yet pointed to Akamai).

---

## Step 2: TLS Certificate & Handshake Check (`openssl`)

Verify Akamai terminates HTTPS with a valid certificate matching the hostname:

```bash
openssl s_client -connect "${TARGET_HOST}:443" -servername "$TARGET_HOST" </dev/null 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates -ext subjectAltName
```

- **Expected (Ready):** Valid, non-expired certificate whose `subjectAltName` covers `$TARGET_HOST` (exact match or wildcard).
- **Not Ready:** TLS handshake failure or mismatched/default Akamai certificate.

---

## Step 3: HTTP Routing & Akamai Debug Headers Check (`curl`)

Test the `POST /catalog` path with Akamai Pragma debug headers:

```bash
curl -i -v -X POST "https://${TARGET_HOST}/catalog" \
  -H "Content-Type: application/json" \
  -H "Pragma: akamai-x-cache-on, akamai-x-get-request-id, akamai-x-check-cacheable" \
  -d '{}'
```

### Interpreting the Response

| `curl` Result | Meaning |
|---|---|
| **`502 Bad Gateway` / `503 Service Unavailable` / `504 Gateway Timeout`** with `Server: AkamaiGHost` / `Reference #18...` | **Akamai side is configured.** Akamai accepted TLS + Property routing and attempted to connect to the origin (F5/Route 53/API GW), which is not yet resolving or responding on the AWS side. |
| **`404 Not Found`** with JSON `{"message":"Not Found"}` (AWS API Gateway format) | **Full ingress chain (`Akamai -> F5 -> Route 53 -> API GW`) is already working.** Only the `POST /catalog` route is missing on API Gateway. |
| **`403 Forbidden`** with `AkamaiGHost` / `Reference #18...` | Akamai handles the hostname, but **WAF / IP allowlist / mTLS** blocked the client (e.g., restricted to AEMaaCS IPs or corporate VPN). Retry from an allowlisted network/VPN or share the `Reference #18...` ID with the Akamai team. |
| **`400 Bad Request` (`Invalid URL`)** from `AkamaiGHost` | **Akamai Property is NOT active for this hostname.** DNS points to Akamai, but no active Property Manager config serves this hostname on the target network. |
| **`Could not resolve host`** | DNS record is missing on public DNS (changes may only be live on Akamai Staging - see below). |

---

## Bonus: Testing Against Akamai Staging (Before Public DNS Cutover)

If the Akamai team deployed only to **Akamai Staging**, ask them for the staging edge hostname (e.g., `<edge>.edgekey-staging.net`), resolve its IP, and test with `curl --resolve`:

```bash
STAGING_IP=$(dig +short "<edge>.edgekey-staging.net" | tail -n 1)

curl -i -v --resolve "${TARGET_HOST}:443:${STAGING_IP}" \
  -X POST "https://${TARGET_HOST}/catalog" \
  -H "Content-Type: application/json" \
  -H "Pragma: akamai-x-cache-on, akamai-x-get-request-id, akamai-x-check-cacheable" \
  -d '{}'
```
