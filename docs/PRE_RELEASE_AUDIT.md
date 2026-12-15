# GreatBot — Pre-GitHub Publication Audit Report

**Audit Date:** 2026-12-15  
**Target Version:** `1.0.0`  
**Audit Scope:** Full-stack discovery, feature verification, frontend/backend/database review, application security audit, automated testing, deployment readiness, documentation accuracy, and open-source repository hygiene.

---

## 1. Executive Verdict

**Release Readiness:** **CONDITIONAL GO (Ready for Public GitHub v1.0.0 Release)**

GreatBot is a genuinely functional, well-structured self-hosted multi-agent platform—not a UI mockup. All core MVP capabilities (multi-agent CRUD, persistent per-agent conversations with SSE streaming, 12-state autonomous task runtime, multi-agent coordinator, resilient 6-provider web search with anti-hallucination research guards, report & image generation, memory store, schedules, approvals, files, notifications, activity feed, and full JWT/CSRF/SSRF/AES-256-GCM security architecture) are wired end-to-end across React 19, Express 5, Socket.IO, BullMQ/embedded workers, and MongoDB/local-disk persistence.

All **Critical (P0)** and **High (P1)** issues discovered during this audit—including overly permissive wildcard CORS/Socket.IO origins, missing refresh-token revocation on logout, cross-provider fallback model incompatibility, regex DoS on activity filtering, cross-tenant `agentId`/`taskId` ownership gaps, local-store prototype pollution protection, a high-severity `ws` dependency DoS vulnerability, Docker/Nginx deployment gaps, and missing open-source repository files—have been **remediated and regression-tested**.

Remaining items are **Medium/Low operational limitations** that are transparently documented for self-hosters (e.g., Google Calendar/Drive OAuth plumbing exists without executable tool adapters yet; local-disk mode is strictly single-node; in-memory OAuth state and stateless webhook replay windows should be hardened before multi-instance scaling).

---

## 2. Repository & Architecture Summary

| Layer | Technology & Verified Inventory |
|---|---|
| **Frontend** | React 19, Vite 8, Tailwind CSS 4 (`client/src/`). 16 pages (`LoginPage`, `DashboardPage`, `BotsPage`, `BotWizardPage`, `BotChatPage`, `TasksPage`, `TaskDetailPage`, `FilesPage`, `ResearchReportsPage`, `ModelsProvidersPage`, `MemoryPage`, `SchedulesPage`, `IntegrationsPage`, `ActivityPage`, `NotificationsPage`, `SettingsPage`), dark zinc-950/zinc-900 UI, SSE chat streaming + Socket.IO live updates. |
| **Backend API** | Node.js ESM + Express 5 (`server/src/`). 16 route modules mounted under `/api/v1/*`: `auth`, `users`, `agents`, `conversations`, `tasks`, `reports`, `files`, `models`, `memories`, `schedules`, `integrations`, `approvals`, `activity`, `notifications`, `dashboard`, `webhooks`. |
| **Database & Persistence** | 15 unified repository collections (`server/src/models/schemas.js`, `server/src/db/repositories.js`): `users`, `agents`, `conversations`, `messages`, `tasks`, `taskSteps`, `memories`, `scheduledJobs`, `integrations`, `approvals`, `activityEvents`, `notifications`, `generatedFiles`, `reports`, `modelProviders`. Dual backend: MongoDB/Mongoose in production, atomic JSON `LocalStore` (`.greatbot-data/store.json`) for zero-config single-node dev/test. |
| **Runtime & Queues** | Shared reusable orchestrator (`server/src/runtime/orchestrator.js`), multi-agent coordinator (`coordinator.js`), 12-state task FSM (`stateMachine.js`), BullMQ + Redis queues (`queues/taskQueue.js`) with automatic in-process worker fallback (`DISABLE_EMBEDDED_WORKER` toggle). |
| **AI, Image & Search** | 4 text providers (`gemini`, `groq` [default `openai/gpt-oss-20b`], `openai`, `anthropic`), 3 dedicated image providers (`openai_images`, `gemini_images`, `stability`), 6 modular web search providers (`tavily`, `brave`, `exa`, `serper`, `searxng`, `duckduckgo`) with fallback, retry+jitter, and honest `blocked` research guards. |
| **Tools** | 15 registered built-in tools (`server/src/tools/builtinTools.js`) gated by `permissions.js` policies (`auto`, `require_approval`, `disabled`) and SSRF-protected `safeFetch`. |

---

## 3. Comprehensive Audit Findings & Remediation Status

### 3.1 Security Findings

| ID | Severity | Area | Affected Files | Evidence & Impact | Fix Applied / Status |
|---|---|---|---|---|---|
| **SEC-01** | **High** | CORS & Socket.IO Origin Policy | `server/src/config/env.js`, `server/src/app.js`, `server/src/sockets/socketServer.js`, `server/src/server.js`, `.env.example` | `isAllowedOrigin` previously accepted arbitrary `*.vercel.app` and `*.run.app` origins, and Socket.IO fell back to `origin: true`. Any attacker hosting a site on Vercel or Cloud Run could make credentialed cross-origin requests or open authenticated WebSockets. | **FIXED** — Removed blanket hosting wildcards, added explicit `CORS_ALLOWED_ORIGINS` allowlist + exact `CLIENT_URL` + exact same-host match, and wired the same strict validator into Socket.IO. Verified by `security.audit.test.js`. |
| **SEC-02** | **High** | Session Revocation on Logout & Password Change | `server/src/routes/auth.routes.js`, `server/src/routes/users.routes.js`, `client/src/pages/SettingsPage.jsx` | `POST /api/v1/auth/logout` cleared the refresh cookie without incrementing `authMeta.tokenVersion`, leaving stolen refresh/access tokens valid until expiry. Changing password invalidated the active session without seamlessly rotating the current device's tokens. | **FIXED** — Logout now increments `tokenVersion` before clearing cookies; password change increments `tokenVersion` to revoke other devices and returns a rotated access token + refresh cookie for the active client. Verified by `security.audit.test.js`. |
| **SEC-03** | **High** | Third-Party Dependency Vulnerability | `package.json`, `bun.lock` | `bun audit` detected a High-severity DoS vulnerability in `ws@8.21.3` (transitive dependency via Socket.IO/engine.io). | **FIXED** — Added `"overrides": { "ws": ">=8.23.0" }` and reinstalled dependencies. `bun audit` now reports **0 vulnerabilities** across 387 packages. |
| **SEC-04** | **Medium** | Regex DoS / Unescaped `$regex` Filter | `server/src/routes/activity.routes.js` | `req.query.eventType` was passed directly into `{ $regex: req.query.eventType, $options: "i" }`, allowing malformed patterns (500 errors) or catastrophic backtracking. | **FIXED** — Escaped all regex metacharacters before building `$regex`. Verified by `security.audit.test.js`. |
| **SEC-05** | **Medium** | Cross-Tenant Optional Foreign-Key References | `server/src/routes/files.routes.js`, `server/src/routes/memories.routes.js`, `server/src/routes/reports.routes.js` | Optional `agentId` and `taskId` filters/assignments were not verified against the caller's `userId`, allowing records to reference another tenant's resource IDs. | **FIXED** — Added explicit ownership checks returning `404` when `agentId`/`taskId` does not belong to `req.user.id`. Verified by `security.audit.test.js`. |
| **SEC-06** | **Medium** | Prototype Pollution Defense in LocalStore | `server/src/db/localStore.js` | Dotted path helpers `getByPath` and `setByPath` did not explicitly reject `__proto__`, `prototype`, or `constructor` segments. | **FIXED** — Added `FORBIDDEN_KEYS` guard in `getByPath`/`setByPath`. Verified by `security.audit.test.js`. |
| **SEC-07** | **Low** | Markdown Link Protocol Defense | `client/src/components/ui/Markdown.jsx` | Anchor rendering relied solely on `react-markdown` defaults without an explicit protocol allowlist. | **FIXED** — Added defensive `http:` / `https:` / `mailto:` protocol check before rendering clickable anchors. |
| **SEC-08** | **Medium** | In-Memory OAuth State Map | `server/src/modules/integrations/integrationService.js` | `oauthStates` is stored in an in-memory `Map()`. Works reliably on single-node servers, but multi-instance/serverless deployments can lose state between authorize and callback requests. | **OPEN (RESIDUAL)** — Documented in `SECURITY_AUDIT.md`, `DEPLOYMENT.md`, and `IMPLEMENTATION_STATUS.md` as a multi-instance scaling prerequisite. |
| **SEC-09** | **Low** | Webhook Replay Window | `server/src/routes/webhooks.routes.js` | Verifies HMAC-SHA256 using `crypto.timingSafeEqual`, but lacks a signed timestamp/nonce window to prevent replaying captured payloads. | **OPEN (RESIDUAL)** — Documented in `SECURITY_AUDIT.md` for post-v1.0 hardening. |

### 3.2 Backend, AI Runtime & API Findings

| ID | Severity | Area | Affected Files | Evidence & Impact | Fix Applied / Status |
|---|---|---|---|---|---|
| **BE-01** | **High** | Cross-Provider Model Fallback | `server/src/ai/providers/openaiCompat.js`, `server/src/ai/modelRouter.js` | Falling back from Gemini/Anthropic to Groq/OpenAI passed the original provider's model ID (e.g., `gemini-2.5-flash`), causing immediate provider 400/404 errors during fallback. | **FIXED** — Added `isCompatibleModel` guards on `groqProvider` and `openaiProvider` so incompatible model IDs gracefully default to `env.groqModel` / `env.openaiModel`; `modelRouter` now logs and returns the actual executed `result.model`. |
| **BE-02** | **Medium** | Dashboard Summary Metric Truncation | `server/src/routes/dashboard.routes.js` | `pendingApprovals` and `activeSchedules` metrics counted `.length` of `limit: 5` preview arrays instead of exact collection counts. | **FIXED** — Replaced preview-array `.length` with exact `repos.approvals.count(...)` and `repos.scheduledJobs.count(...)` queries. |
| **BE-03** | **Medium** | Google Calendar & Drive Tools Incomplete | `server/src/tools/builtinTools.js`, `server/src/tools/permissions.js`, `server/src/modules/integrations/integrationService.js` | OAuth plumbing, connect/disconnect routes, and default tool policies (`calendar_list`, `calendar_create_event`, `drive_search`) exist, but no executable tool handlers are registered in `builtinTools.js`. | **OPEN (DOCUMENTED)** — Honestly documented as `PARTIALLY IMPLEMENTED` in `FEATURE_VERIFICATION.md`, `IMPLEMENTATION_STATUS.md`, and `README.md` roadmap. |
| **BE-04** | **Low** | `browser_navigate` Static HTTP Fetch | `server/src/tools/builtinTools.js` | `browser_navigate` fetches pages via SSRF-safe HTTP and extracts text/links rather than running headless Chromium, so JS-only SPAs cannot be rendered/clicked. | **OPEN (DOCUMENTED)** — Documented in `FEATURE_VERIFICATION.md` and `README.md` roadmap. |

### 3.3 Frontend Findings

| ID | Severity | Area | Affected Files | Evidence & Impact | Fix Applied / Status |
|---|---|---|---|---|---|
| **FE-01** | **Medium** | Bot Wizard & Settings Policy Parity | `client/src/pages/BotWizardPage.jsx`, `client/src/pages/SettingsPage.jsx` | Bot creation wizard omitted the `imageGeneration` capability toggle and `web_research` / `generate_image` tool policy rows; Settings omitted labels for `web_research` / `generate_image`. | **FIXED** — Added `imageGeneration` toggle and `web_research` / `generate_image` policy controls in `BotWizardPage.jsx` and labels in `SettingsPage.jsx`. |
| **FE-02** | **Low** | Initial Light Flash on Load | `client/index.html` | `<body>` had no dark background class before Tailwind/React hydrated, causing a brief white flash. | **FIXED** — Set `class="bg-zinc-950 text-zinc-100 antialiased"` on `<body>`. |
| **FE-03** | **Low** | Code Hygiene & Mock Scan | `client/src/**` | Audited all 16 pages and components for hardcoded mock data, `dangerouslySetInnerHTML`, `TODO`/`FIXME`, and `console.log`. | **VERIFIED CLEAN** — Zero mock data arrays, zero `dangerouslySetInnerHTML`, zero leftover `TODO`/`FIXME` or `console.log`. |

### 3.4 Deployment, Testing & Repository Hygiene Findings

| ID | Severity | Area | Affected Files | Evidence & Impact | Fix Applied / Status |
|---|---|---|---|---|---|
| **OPS-01** | **High** | Broken Fresh-Clone Docker Build | `server/Dockerfile`, `client/Dockerfile`, `client/nginx.conf`, `docker-compose.yml` | `server/Dockerfile` copied non-existent `server-assets` and expected prebuilt `client/dist`; `client/Dockerfile` lacked Nginx SPA fallback (`try_files`), breaking deep-link refreshes; `docker-compose.yml` ran duplicate embedded workers alongside the standalone worker and omitted Search/Image/CORS env vars. | **FIXED** — Converted `server/Dockerfile` to multi-stage build, added `client/nginx.conf` SPA fallback, added `DISABLE_EMBEDDED_WORKER: "true"` on `api`, enforced required secret guards (`:?`), and forwarded all Search, Image, Model, and CORS env vars in `docker-compose.yml`. |
| **OPS-02** | **High** | Missing `.gitignore` & OSS Governance Files | `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `.github/**` | Repository had no `.gitignore` (risking accidental commit of `.env`, `.greatbot-data/`, `node_modules/`), no `CONTRIBUTING.md`, no `SECURITY.md`, no `CHANGELOG.md`, and no GitHub issue/PR templates. | **FIXED** — Created comprehensive `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, and `.github/` bug/feature/PR templates. |
| **OPS-03** | **Medium** | `npm test` Environment Guard | `package.json`, `server/package.json` | Running plain `npm test` without `NODE_ENV=test` could target non-test configuration. | **FIXED** — Prefixed `NODE_ENV=test` in both root and server `test` scripts. |
| **OPS-04** | **Medium** | Stale Docs & Dead Files | `server-assets/assets.js`, `client/README.md`, `README.md`, `docs/*.md`, `docs/openapi.yaml` | Unused `server-assets/assets.js` and Vite template `client/README.md` existed; docs referenced outdated 11-state FSM and missed new search/image/CORS env vars and routes. | **FIXED** — Deleted dead files; synchronized `README.md`, `docs/API.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/DEVELOPMENT.md`, `docs/SECURITY.md`, and `docs/openapi.yaml`. |
| **OPS-05** | **Info** | Git History Unavailable in Container | Workspace root | Container workspace has no `.git/` directory, so historical commits could not be scanned for past secrets. | **OPEN (PRE-PUSH CHECK)** — Added `.gitignore` and included secret-history scan step in `docs/RELEASE_CHECKLIST.md` before first `git push`. |

---

## 4. Verification Evidence

- **Automated Test Suites (`npm test`)**: Executed all 5 test files (`unit.test.js`, `api.integration.test.js`, `mvp.acceptance.test.js`, `search.research.test.js`, `security.audit.test.js`) using deterministic test AI/image/search providers — **31 / 31 passing**.
- **Dependency Audit (`bun audit`)**: **0 vulnerabilities** across 387 packages.
- **Production Frontend Build (`npm run build`)**: Clean Vite 8 production bundle with zero warnings/errors.
- **Live Browser Verification**: Verified running app on `http://localhost:3000` in headless Chromium (login, registration, dashboard, models, tasks) with zero console or page errors.
- **Scope Honesty**: Live third-party API keys (Gemini, Groq, OpenAI, Anthropic, Tavily, Brave, Exa, Stability, Gmail/GitHub OAuth) were not exercised with live credentials during CI verification; their adapters were verified via source inspection and deterministic provider harnesses.
