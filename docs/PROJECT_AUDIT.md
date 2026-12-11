# GreatBot — Project Audit Report

**Audit Date:** December 10, 2026  
**Repository:** GreatBot  
**Auditor Role:** Principal Software Architect & Security Engineer  

---

## 1. Existing Project Structure

```text
GreatBot/
├── LICENSE
├── metadata.json
├── package.json                      # Root npm workspace wrapper added during bootstrap
├── client/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   ├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
│   ├── public/
│   │   ├── character_1.png ... character_9.png
│   │   ├── favicon.svg
│   │   ├── logo.svg
│   │   └── pattern.svg
│   └── src/
│       ├── App.jsx
│       ├── index.css
│       ├── main.jsx
│       ├── assets/assets.js          # Static dummy datasets (DUMMY_USER, DUMMY_BOTS, etc.)
│       ├── components/
│       │   ├── layout/
│       │   │   ├── AppLayout.jsx
│       │   │   ├── Header.jsx
│       │   │   ├── ProtectedRoute.jsx
│       │   │   └── Sidebar.jsx
│       │   └── ui/
│       │       ├── Button.jsx
│       │       ├── Card.jsx
│       │       ├── Dropdown.jsx
│       │       ├── EmptyState.jsx
│       │       ├── Input.jsx
│       │       ├── LoadingState.jsx
│       │       ├── Markdown.jsx
│       │       ├── Modal.jsx
│       │       ├── StatusBadge.jsx
│       │       └── Table.jsx
│       ├── pages/
│       │   ├── BotChatPage.jsx
│       │   ├── BotsPage.jsx
│       │   ├── BotWizardPage.jsx
│       │   ├── DashboardPage.jsx
│       │   ├── FilesPage.jsx
│       │   ├── LoginPage.jsx
│       │   ├── TaskDetailPage.jsx
│       │   └── TasksPage.jsx
│       └── utils/
│           ├── botIcons.jsx
│           └── botTemplates.js
└── server-assets/
    └── assets.js                     # Partial backend utility helpers (unused by any server)
```

---

## 2. Existing Functionality Audit (Page-by-Page)

| Page / Component | Current Status | Mock / Dummy Usage | Missing / Broken Behavior |
|---|---|---|---|
| `LoginPage.jsx` | UI complete | `const { login, signup } = { login: () => {}, signup: () => {} }` | No real auth API, no session persistence, always succeeds with no-op |
| `ProtectedRoute.jsx` | UI complete | Hardcoded `DUMMY_USER`, `loading: false` | Does not verify session; everyone appears signed in as "John Doe" |
| `Sidebar.jsx` | UI complete | Hardcoded `DUMMY_USER`, no-op `logout` | Missing links to Memory, Schedules, Integrations, Activity, Notifications, Settings |
| `DashboardPage.jsx` | UI complete | Reads `DUMMY_DASHBOARD` | `handleQuickTask` validates input then does nothing; no live metrics, approvals, schedules, or notifications |
| `BotsPage.jsx` | UI complete | Reads `DUMMY_BOTS` | `handleDelete` is a no-op; no edit capability, no permission/model config, no status toggle |
| `BotWizardPage.jsx` | UI complete | Uses `BOT_TEMPLATES` | `handleSave` sets `saving = true` and navigates to `/bots` without saving anything |
| `BotChatPage.jsx` | UI complete | Reads `DUMMY_BOTS` + `DUMMY_CHAT_SESSION` | `handleSend` appends an optimistic user message and never invokes an AI backend or persists messages; `handleClear` only clears React state |
| `TasksPage.jsx` | UI complete | Reads `DUMMY_TASKS` + `DUMMY_BOTS` | Status filter buttons update state but `loadTasks` ignores `statusFilter`; Create, Cancel, Retry, Delete handlers are no-ops |
| `TaskDetailPage.jsx` | UI complete | Reads `DUMMY_TASKS` | Cancel/Retry only show a toast; polling re-reads static array; no pause/resume, no step outputs, no approval cards |
| `FilesPage.jsx` | UI complete | Reads `DUMMY_FILES` | Format filter ignored; Download points to `#`; Delete is a no-op |
| `UI Components` | Complete & reusable | None | `StatusBadge.jsx` only covers 5 states (`pending`, `running`, `completed`, `failed`, `cancelled`); needs full agent state machine badges (`idle`, `planning`, `queued`, `waiting_approval`, `waiting_input`, `sleeping`, `paused`) |

---

## 3. Audit of `server-assets/assets.js`

### Reusable Utilities
- `getMimeType(filenameOrExt)` — useful MIME resolution with code-extension overrides (`.ts`, `.tsx`, `.js`, `.jsx`, `.sql`, `.md`, `.log`).
- `sanitizeFilenameWithExtension(name, fallbackExt)` — good baseline filename sanitization (should be paired with strict `path.resolve` directory confinement).
- `buildContentDisposition(downloadName, inline)` — safe download header builder (replace deprecated `escape()` with RFC 5987 encoding).
- `getToolProgressLabel(toolName, args)` — clean human-readable tool labels (expand to cover new integration/memory/approval tools).
- `collectToolFindings`, `truncateText`, `normalizeSearchResults`, `sanitizeHttpHeaders`, `buildRequestBody`, `formatReportContent`, `buildSystemPrompt`, `buildSynthesisPrompt`, `resolveTaskAbortError`.

### Architectural Limitations & Security Defects in `server-assets/assets.js`
1. **In-Memory Concurrency Registry (`activeTaskControllers = new Map()`)**: Cannot survive process restarts or scale across multiple worker processes. Must be replaced by persistent task leases, worker heartbeats, and queue-backed cancellation/recovery.
2. **Insufficient SSRF Protection (`validateUrl`)**: Only performs lexical hostname checks (`localhost`, `127.0.0.1`, `::1`, `.local`). Vulnerable to:
   - Private RFC 1918 IP ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`).
   - Cloud metadata endpoints (`169.254.169.254`, `169.254.0.0/16`).
   - IPv6 ULA/link-local (`fc00::/7`, `fe80::/10`, IPv4-mapped `::ffff:127.0.0.1`).
   - DNS rebinding / hostnames resolving to private IPs (no `dns.lookup` verification).
   - Unvalidated HTTP redirects pointing to internal targets.
3. **No Tool Authorization or Approval Gate**: Prompts instruct the LLM to call tools, with no server-side RBAC, permission matrix (`ALLOW` / `APPROVAL_REQUIRED` / `DENY`), or human-in-the-loop pause/resume.
4. **No Prompt Injection Isolation**: Tool outputs and external webpage content are concatenated directly without untrusted-content framing or policy boundary enforcement.
5. **No Server Entrypoint**: `server-assets/assets.js` imports `mime-types`, which is not even installed in any `package.json`, and has no Express app, routes, models, or workers.

---

## 4. Missing Core Capabilities

1. **Backend Server (`server/`)**: No Express API, no route handlers, no request validation, no error middleware, no health checks.
2. **Persistence Layer**: No MongoDB/Mongoose models, no indexes, no tenant ownership enforcement, no durable storage.
3. **Authentication & Security**: No user registration/login, no password hashing, no JWT access/refresh tokens, no rate limiting, no credential encryption, no audit trail.
4. **Autonomous AI Agent Runtime**: No LLM provider abstraction, no state machine, no planner/executor/evaluator loop, no checkpointing, no worker recovery.
5. **Tool Registry**: No standardized tool interface, no SSRF-hardened HTTP/web/browser tools, no file creation/download storage, no integration adapters.
6. **Always-On Background Execution**: No Redis/BullMQ queues, no worker process, no recurring/one-time scheduler, no webhook/event processor.
7. **Persistent Memory System**: No working/episodic/semantic/procedural memory storage, extraction pipeline, deduplication, embedding/keyword search, or Memory UI.
8. **Human Approvals & Safety**: No approval requests, expiration, approve/reject endpoints, or UI approval queue.
9. **Real-Time Communication**: No Socket.IO server/client, no authenticated user rooms, no live event streaming.
10. **New Workspace Pages**: Missing Memory, Schedules, Integrations, Activity, Notifications, and Settings pages.
11. **Testing & DevOps**: No test runner/suite, no Dockerfiles, no `docker-compose.yml`, no `.env.example`, no OpenAPI docs.

---

## 5. Dependency & Environment Audit

- **Client dependencies (`client/package.json`)**: `react@^19.3.1`, `react-dom@^19.3.1`, `react-router-dom@^7.18.5`, `axios@^1.21.1`, `lucide-react@^1.72.0`, `react-hot-toast@^2.6.1`, `react-markdown@^10.1.0`, `remark-gfm@^4.0.1`, `tailwindcss@^4.3.5`, `@tailwindcss/vite@^4.3.5`, `vite@^8.3.8`, `@vitejs/plugin-react@^6.3.0`.
- **Client `.env` Check**: Inspected `client/` directory — no `client/.env` file exists in the repository; no secrets are exposed in the frontend bundle.
- **Missing Dependencies to Install**:
  - Backend runtime: `express`, `cors`, `helmet`, `cookie-parser`, `express-rate-limit`, `bcryptjs`, `jsonwebtoken`, `zod`, `mongoose`, `ioredis`, `bullmq`, `socket.io`, `mime-types`, `cron-parser`, `@google/genai`.
  - Frontend realtime: `socket.io-client`.
  - Testing: `supertest` (plus Node's built-in `node:test` runner for fast deterministic backend/runtime/security tests).

---

## 6. Recommended Implementation Priorities

1. **Foundation**: Root + `server/` architecture, Express + Socket.IO + Vite dev server on port 3000, Mongoose schemas + automatic persistent local fallback when `MONGODB_URI` is unconfigured, BullMQ queues + durable local worker fallback when `REDIS_URL` is unconfigured.
2. **Auth & Security**: Registration, login, refresh, logout, `bcryptjs` hashing, in-memory Bearer JWT + `HttpOnly` refresh cookie, tenant isolation middleware, Zod validation, SSRF protection, AES-256-GCM encryption, rate limiting.
3. **Agent Runtime & Tools**: Provider-independent AI router (Gemini `@google/genai`, Groq, OpenAI, Anthropic), 11-state task state machine, bounded execution loop, checkpoints, permission-aware tool registry (`ALLOW` / `APPROVAL_REQUIRED` / `DENY`), file persistence.
4. **Memory, Schedules, Integrations & Approvals**: 4-category memory pipeline with semantic + keyword retrieval, timezone-aware recurring/one-time scheduler, OAuth integration framework (Gmail, Calendar, Drive, GitHub, HTTP), approval workflow with resume-on-approve.
5. **Frontend & Real-Time**: Preserve existing GreatBot dark UI, remove all `DUMMY_*` imports, wire every page to `/api/v1/*` and Socket.IO, add Memory, Schedules, Integrations, Activity, Notifications, and Settings pages.
6. **Testing, Docker & Docs**: Automated unit/integration/security tests, `docker-compose.yml` + Dockerfiles, OpenAPI spec, complete documentation suite, and live browser verification.
