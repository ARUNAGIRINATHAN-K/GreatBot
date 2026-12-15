# GreatBot — System Architecture

## 1. High-Level Architecture

GreatBot uses a modular full-stack architecture that runs as a unified development/sandbox service on port 3000 (Express + Socket.IO + Vite middleware), deploys to Vercel as multi-service (`client` + `server` via `vercel.json`), and scales cleanly into separate containerized services (`api`, `worker`, `mongo`, `redis`) via Docker Compose in production.

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        React 19 + Tailwind CSS 4 SPA                       │
│  Dashboard │ Agents │ Chat (SSE) │ Tasks │ Reports │ Files │ Models │ Logs │
│                 Axios (/api/v1/*)   +   Socket.IO Client                   │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ HTTP / SSE + WebSocket (Port 3000)
┌───────────────────────────────▼────────────────────────────────────────────┐
│                     Express 5 API & Socket.IO Server                       │
│   Auth (JWT + Refresh Cookie) │ Zod Validation │ Rate Limit │ Tenant Guard │
│   Modules: auth, users, agents, conversations, tasks, reports, files,      │
│            models, memory, schedules, integrations, approvals, activity,   │
│            notifications, dashboard, webhooks                              │
└──────────┬──────────────────────────────┬──────────────────────────────────┘
           │                              │
           ▼                              ▼
┌──────────────────────┐      ┌──────────────────────────────────────────────┐
│  Queue & Scheduler   │      │    Autonomous Runtime & DAG Coordinator      │
│  BullMQ (Redis) or   │─────▶│  Coordinator (Subtasks/Cycle Guard) ->       │
│  Durable Local Queue │      │  Orchestrator -> 12-State FSM -> Checkpoints │
└──────────┬───────────┘      └───────┬───────────────────────┬──────────────┘
           │                          │                       │
           ▼                          ▼                       ▼
┌──────────────────────┐   ┌────────────────────┐   ┌────────────────────────┐
│  Persistence Layer   │   │ Text & Image AI    │   │  Permissioned Tool     │
│  MongoDB (15 Models) │   │ Registry & Routers │   │  Registry + SSRF Guard │
│  or Atomic Disk DB   │   │ Text: Gemini/Groq/ │   │  Web/Research │ HTTP │ │
│  (.greatbot-data)    │   │ OpenAI/Anthropic   │   │  6-Format Reports │    │
│                      │   │ Image: OpenAI/     │   │  Images │ Memory │     │
│                      │   │ Gemini/Stability   │   │  Integrations          │
└──────────────────────┘   └────────────────────┘   └────────────────────────┘
```

---

## 2. Backend Module Layout (`server/src/`)

```text
server/
├── package.json
├── Dockerfile
└── src/
    ├── config/
    │   ├── env.js                 # Validated environment variables & runtime secrets
    │   └── database.js            # MongoDB (Mongoose) connection + persistent disk store fallback
    ├── models/
    │   └── schemas.js             # All 15 Mongoose schemas with compound indexes & validation
    ├── db/
    │   ├── localStore.js          # Atomic JSON-backed document store (Mongo-compatible query API)
    │   └── repositories.js        # Unified repository facade (Mongoose <-> LocalStore seamlessly)
    ├── middleware/
    │   ├── auth.js                # JWT verification, refresh cookie helpers, CSRF origin check
    │   ├── rateLimit.js           # Tiered rate limiters for auth, API, and webhook routes
    │   ├── validate.js            # Zod schema validator + NoSQL operator injection sanitizer
    │   └── errorHandler.js        # Standardized JSON error responses
    ├── ai/
    │   ├── providers/
    │   │   ├── geminiProvider.js  # @google/genai (gemini-4-hydrogen, gemini-embedding-2)
    │   │   ├── openaiCompat.js    # OpenAI & Groq Chat Completions with function calling
    │   │   └── anthropic.js       # Anthropic Messages API with tool use
    │   ├── modelRegistry.js       # Centralized text & image capability catalog + usage tracking
    │   ├── modelRouter.js         # Text/tool-calling provider selection & fallback chain
    │   ├── imageRouter.js         # Dedicated image generation router (rejects text-only models)
    │   └── prompts.js             # System prompts, untrusted-data framing, memory prompts
    ├── tools/
    │   ├── search/                # Modular search providers (Tavily, Brave, Exa, Serper, SearXNG, DDG) + retry/fallback
    │   ├── ssrfGuard.js           # Scheme check, DNS resolution, private/metadata IP blocking
    │   ├── permissions.js         # ALLOW / APPROVAL_REQUIRED / DENY policy resolver
    │   ├── registry.js            # Standardized tool registry & Zod-validated executor
    │   └── builtinTools.js        # Multi-provider web search/research, browser, HTTP, reports, images, memory, integrations
    ├── runtime/
    │   ├── stateMachine.js        # 12-state FSM (including blocked) with strict transition validation
    │   ├── checkpointManager.js   # Step-by-step checkpoint persistence & recovery helpers
    │   ├── coordinator.js         # Multi-agent DAG subtask planner, cycle guard, bounded concurrency & handoff
    │   └── orchestrator.js        # Unified autonomous loop for tasks, streaming chats, schedules, events
    ├── modules/
    │   ├── memory/memoryService.js            # Extraction, classification, deduplication, hybrid search
    │   ├── scheduler/schedulerService.js      # Cron/interval parsing, nextRunAt, due-job poller
    │   ├── integrations/integrationService.js # OAuth state/callback, AES-256-GCM vault, health checks
    │   ├── approvals/approvalService.js       # Approval lifecycle, expiration, task resume
    │   ├── activity/activityService.js        # Filterable audit logging + notifications + socket emit
    │   ├── reports/reportService.js           # 6-format structured reports (md, pdf, docx, html, csv, json)
    │   └── files/fileService.js               # Magic-byte validated uploads, image assets, previews & downloads
    ├── queues/
    │   └── queueManager.js        # BullMQ (when REDIS_URL set) + durable in-process worker fallback
    ├── sockets/
    │   └── socketServer.js        # JWT-authenticated Socket.IO server with user:<id> rooms
    ├── routes/
    │   ├── index.js               # Mounts all 16 /api/v1/* routers
    │   ├── auth.routes.js
    │   ├── users.routes.js
    │   ├── agents.routes.js
    │   ├── conversations.routes.js
    │   ├── tasks.routes.js
    │   ├── reports.routes.js
    │   ├── files.routes.js
    │   ├── models.routes.js
    │   ├── memories.routes.js
    │   ├── schedules.routes.js
    │   ├── integrations.routes.js
    │   ├── approvals.routes.js
    │   ├── activity.routes.js
    │   ├── notifications.routes.js
    │   ├── dashboard.routes.js
    │   └── webhooks.routes.js
    ├── utils/
    │   ├── crypto.js              # AES-256-GCM encryption/decryption & HMAC-SHA256 verification
    │   └── files.js               # Confined path resolution & MIME/filename sanitization
    ├── app.js                     # Express application factory (testable via Supertest)
    ├── server.js                  # HTTP + Socket.IO + Vite dev middleware / static dist server
    ├── worker.js                  # Standalone background worker process (for Docker / production)
    └── vercel.js                  # Express entrypoint for Vercel multi-service deployment
```

---

## 3. Agent Runtime State Machine

```text
  idle ──▶ queued ──▶ planning ──▶ running ──▶ completed
                        │  ▲         │  │  ▲
                        │  │         │  │  └── (approved / resumed)
                        │  │         ▼  ▼
                        │  │   waiting_approval / waiting_input / paused / sleeping
                        │  │         │
                        ▼  └─────────┼──▶ cancelled
                      failed ◀───────┘
```

- Every state transition is validated by `assertValidTransition(from, to)`.
- Checkpoints persist `{ plan, currentStep, messages, toolFindings, pendingApprovalId, idempotencyKeys, leaseOwner, leaseExpiresAt }`.
- Multi-agent parent objectives (`orchestrationMode: "multi_agent"`) validate subtask dependency graphs in two passes via `detectDependencyCycle`, execute ready subtasks with bounded concurrency, pass only summarized upstream outputs (`sharedContext`) between agents without leaking private permissions or credentials, and synthesize the final deliverable.
- Worker recovery on startup inspects tasks in `running`/`planning` whose `leaseExpiresAt < now`: tasks with safe resumable checkpoints are re-queued without repeating already-committed idempotency keys; tasks mid-flight on non-idempotent calls transition cleanly to `failed` with a clear recovery note.

---

## 4. Dual-Mode Persistence & Queue Resilience (15 Collections)

All 15 collections (`users`, `agents`, `conversations`, `messages`, `tasks`, `taskSteps`, `memories`, `scheduledJobs`, `integrations`, `approvals`, `activityEvents`, `notifications`, `generatedFiles`, `reports`, `modelProviders`) share a single repository interface (`server/src/db/repositories.js`):

1. **Production Mode (MongoDB + Redis configured):**
   - `MONGODB_URI` connects Mongoose with all 15 validated schemas and compound indexes.
   - `REDIS_URL` connects BullMQ queues (`agent-tasks`, `scheduled-jobs`, `events`, `memory`, `notifications`), enabling separate horizontally scalable `worker` containers (`node server/src/worker.js`).
2. **Local / Sandbox Mode (no external `mongod` or `redis-server` running):**
   - Repositories persist atomically to `.greatbot-data/store.json` (surviving server restarts while enforcing the exact same ownership, pagination, sorting, and unique constraints).
   - The Queue Manager runs durable background jobs and the recurring scheduler loop inside the server process with the exact same lease, checkpoint, cancellation, pause/resume, and recovery guarantees.

---

## 5. Security Architecture

- **Authentication:** `bcryptjs` password hashing (10 rounds), short-lived JWT access tokens (15m) held strictly in React/JS memory, and 7-day refresh tokens in `HttpOnly` cookies (revoked via `tokenVersion` on logout and password change, with CSRF header/origin checks and strict CORS/Socket.IO allowlisting).
- **Authorization:** Every query and mutation across all 15 collections injects `{ userId: req.user.id }` and verifies ownership of linked `agentId`/`taskId` references. No cross-tenant ID enumeration.
- **Server-Side AI Credentials & Modality Isolation:** Text, image, and web-search provider API keys live strictly in server environment variables (never exposed to or collected from the frontend). `imageRouter.js` explicitly rejects text-only model IDs so image generation is always routed to dedicated image adapters.
- **Credential Encryption:** OAuth access/refresh tokens encrypted with AES-256-GCM (random 12-byte IV + auth tag) using `ENCRYPTION_KEY`.
- **Upload & Output Validation:** Uploaded files are capped at 10MB and verified against an extension allowlist plus magic-byte signatures (or plain-text NUL-byte checks). Generated HTML reports escape all dynamic content and strip non-`http:`/`https:` URLs; Markdown links validate safe protocols.
- **SSRF Defense:** Outbound HTTP and web tools validate `http:`/`https:`, resolve DNS via `dns.promises.lookup`, reject private/loopback/link-local/cloud-metadata IPv4 & IPv6 addresses, enforce response size caps, and re-validate every redirect hop.
- **File Confinement:** Generated and uploaded files are stored under `.greatbot-data/files/<userId>/`, validated with `path.resolve` + `path.sep` boundary checks.
- **Prompt Injection Defense:** External content is tagged with `<untrusted_external_content>` boundaries; system instructions explicitly forbid following instructions inside external data; tool authorization (`ALLOW` / `APPROVAL_REQUIRED` / `DENY`) is enforced deterministically in server code.
