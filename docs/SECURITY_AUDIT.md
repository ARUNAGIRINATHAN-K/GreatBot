# GreatBot — Pre-Release Security Audit

**Audit Date:** 2026-12-15  
**Scope:** Full-stack security review of authentication, session lifecycle, authorization & tenant isolation, CORS/Socket.IO origins, injection resistance, SSRF controls, secrets handling, dependency vulnerabilities, and client-side rendering safety.

---

## 1. Security Architecture Highlights (Verified Active)

- **Password Hashing & Credentials**: Passwords hashed via `bcrypt` (12 rounds). No hardcoded default admin accounts or secrets exist in source code.
- **Session & Token Controls**: Short-lived JWT access tokens kept in client memory (`client/src/lib/api.js`), paired with `HttpOnly`, `SameSite=Lax` (and `Secure` in production) refresh cookies. Refresh tokens enforce a per-user `authMeta.tokenVersion` counter that invalidates prior sessions on logout or password change.
- **CSRF Protection**: Double-submit CSRF cookie + `X-CSRF-Token` header validation (`server/src/middleware/csrf.js`) enforced on state-changing routes.
- **Tenant Isolation**: Every user-scoped route requires `requireAuth` and scopes queries by `userId: req.user.id`, including ownership verification on optional linked `agentId` and `taskId` references.
- **Input Validation & Sanitization**: Express routes validate payloads with Zod schemas, apply NoSQL operator key stripping (`middleware/security.js`), escape user regex inputs (`activity.routes.js`), and guard local JSON path helpers against prototype keys (`__proto__`, `prototype`, `constructor`).
- **SSRF Protection**: Outbound agent fetches (`server/src/utils/ssrf.js` -> `safeFetch`) validate `http:`/`https:` schemes, resolve DNS, block loopback/private/link-local/metadata IP ranges (IPv4 & IPv6), and re-validate redirect hops.
- **Secret Storage**: AI, Image, Search, and OAuth keys live strictly in backend environment variables (`.env` / hosting secrets). User OAuth access/refresh tokens are encrypted at rest with AES-256-GCM (`server/src/utils/crypto.js`). No client UI collects or exposes raw provider API keys.
- **HTTP Headers & Rate Limiting**: Helmet security headers, strict CORS allowlisting, and per-route rate limiters (auth, general API, webhook endpoints).

---

## 2. Vulnerabilities Discovered & Remediated

| Finding | Severity | Affected Files | Remediation Applied | Verification |
|---|---|---|---|---|
| **Overly permissive wildcard CORS & Socket.IO origins** (`*.vercel.app`, `*.run.app`, and Socket.IO `origin: true` fallback) | **High** | `server/src/config/env.js`, `server/src/app.js`, `server/src/sockets/socketServer.js`, `server/src/server.js`, `.env.example` | Removed blanket hosting wildcards. Restricted cross-origin access to exact `CLIENT_URL`, explicit `CORS_ALLOWED_ORIGINS` entries, exact same-host requests, and local dev `localhost`/`127.0.0.1`. Wired the exact same validator into Socket.IO. | `security.audit.test.js` confirms untrusted `*.vercel.app` origins are rejected and configured origins are allowed. |
| **Missing refresh-token revocation on logout & session disruption on password rotation** | **High** | `server/src/routes/auth.routes.js`, `server/src/routes/users.routes.js`, `client/src/pages/SettingsPage.jsx` | Logout now increments `user.authMeta.tokenVersion` before clearing cookies, immediately revoking captured refresh/access tokens. Password change increments `tokenVersion` (revoking other devices) while issuing a fresh access token + refresh cookie to the active client. | `security.audit.test.js` confirms old refresh tokens receive `401` after logout and after password change while the rotated token succeeds. |
| **High-severity DoS vulnerability in transitive `ws` dependency (`ws@8.21.3`)** | **High** | `package.json`, `bun.lock` | Added `"overrides": { "ws": ">=8.23.0" }` and reinstalled dependencies. | `bun audit` passes with **0 vulnerabilities** across 387 packages. |
| **Unescaped user input passed to `$regex` on activity feed** | **Medium** | `server/src/routes/activity.routes.js` | Escaped all regex metacharacters on `req.query.eventType` before constructing `{ $regex }`, eliminating regex injection, invalid-pattern 500s, and backtracking DoS. | `security.audit.test.js` sends malformed/regex-heavy `eventType` payloads and confirms safe `200` responses. |
| **Unverified cross-tenant `agentId` / `taskId` references** | **Medium** | `server/src/routes/files.routes.js`, `server/src/routes/memories.routes.js`, `server/src/routes/reports.routes.js` | Added explicit ownership checks against `req.user.id` when optional `agentId` or `taskId` fields are supplied, returning `404` on cross-tenant IDs. | `security.audit.test.js` confirms User B cannot create memories/files/reports linked to User A's agent ID (`404`). |
| **Prototype-key path traversal defense in `LocalStore`** | **Medium** | `server/src/db/localStore.js` | Explicitly blocked `__proto__`, `prototype`, and `constructor` segments in `getByPath` and `setByPath`. | `security.audit.test.js` verifies `Object.prototype` cannot be mutated via nested field paths. |
| **Defensive link protocol filtering in Markdown renderer** | **Low** | `client/src/components/ui/Markdown.jsx` | Restricted clickable Markdown anchor `href` values to `http:`, `https:`, and `mailto:` schemes. | Source inspection + Vite build. |
| **Missing `.gitignore` risking secret/data commits** | **High (Ops)** | `.gitignore` | Added comprehensive `.gitignore` excluding `.env*` (except `.env.example`), `.greatbot-data/`, `node_modules/`, build outputs, and logs. | File created and verified. |

---

## 3. Residual Risks & Operational Guidance

These items do not block an initial open-source release when deployed as documented, but operators should understand them before scaling:

1. **In-Memory OAuth State (`server/src/modules/integrations/integrationService.js`)** — **Medium (Multi-Instance Only)**  
   OAuth CSRF `state` tokens are currently stored in an in-memory `Map()`. This works reliably for single-instance Docker/VPS deployments, but multi-instance or serverless deployments should migrate OAuth state to Redis or MongoDB with TTL expiry.
2. **Webhook Replay Protection (`server/src/routes/webhooks.routes.js`)** — **Low**  
   Incoming webhooks verify HMAC-SHA256 signatures using constant-time comparison, but do not yet enforce a signed timestamp tolerance window (`X-Webhook-Timestamp`) or nonce cache against replay of captured payloads.
3. **Production Secret Provisioning** — **Operational**  
   Operators must generate strong, unique 32+ character values for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `ENCRYPTION_KEY` in production. `docker-compose.yml` now refuses to start without them, and `server/src/config/env.js` blocks startup in `NODE_ENV=production` if insecure defaults are present.
4. **Git Commit History Check (Pre-Push)** — **Operational**  
   Because this workspace container does not contain a `.git/` directory, prior local git history could not be inspected. Before pushing to a public GitHub repository, verify no `.env` or credential files exist in your local git history (`git log --all --stat -- .env`).
