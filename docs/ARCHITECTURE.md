# GreatBot — System Architecture

## 1. High-Level Architecture

GreatBot uses a modular full-stack architecture that runs as a unified development/sandbox service on port 3000 (Express + Socket.IO + Vite middleware) and scales cleanly into separate containerized services (`api`, `worker`, `client`, `mongo`, `redis`) via Docker Compose in production.

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        React 19 + Tailwind CSS 4 SPA                       │
│   Dashboard │ Agents │ Chat │ Tasks │ Memory │ Schedules │ Integrations    │
│                 Axios (/api/v1/*)   +   Socket.IO Client                   │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ HTTP + WebSocket (Port 3000)
┌───────────────────────────────▼────────────────────────────────────────────┐
│                     Express API & Socket.IO Server                         │
│   Auth (JWT + Refresh Cookie) │ Zod Validation │ Rate Limit │ Tenant Guard │
│   Modules: auth, users, agents, conversations, tasks, memory, schedules,   │
│            integrations, approvals, activity, notifications, files         │
└──────────┬──────────────────────────────┬──────────────────────────────────┘
           │                              │
           ▼                              ▼
┌──────────────────────┐      ┌──────────────────────────────────────────────┐
│  Queue & Scheduler   │      │           Autonomous Agent Runtime           │
│  BullMQ (Redis) or   │─────▶│  Orchestrator -> Planner -> Executor ->      │
│  Durable Local Queue │      │  Evaluator -> 11-State Machine -> Checkpoint │
└──────────┬───────────┘      └───────┬───────────────────────┬──────────────┘
           │                          │                       │
           ▼                          ▼                       ▼
┌──────────────────────┐   ┌────────────────────┐   ┌────────────────────────┐
│  Persistence Layer   │   │   AI Model Router  │   │  Permissioned Tool     │
│  MongoDB (Mongoose)  │   │  Gemini (@google/  │   │  Registry + SSRF Guard │
│  or Atomic Disk DB   │   │  genai), Groq,     │   │  Web │ HTTP │ Files │  │
│  (.greatbot-data)    │   │  OpenAI, Anthropic │   │  Memory │ Integrations │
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
    │   └── schemas.js             # All 13 Mongoose schemas with compound indexes & validation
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
    │   ├── modelRouter.js         # Provider selection, fallback metadata, structured errors
    │   └── prompts.js             # System prompts, untrusted-data framing, memory prompts
    ├── tools/
    │   ├── ssrfGuard.js           # Scheme check, DNS resolution, private/metadata IP blocking
    │   ├── permissions.js         # ALLOW / APPROVAL_REQUIRED / DENY policy resolver
    │   ├── registry.js            # Standardized tool registry & Zod-validated executor
    │   └── builtinTools.js        # Web search, webpage fetch, HTTP, report/file, memory, integrations
    ├── runtime/
    │   ├── stateMachine.js        # 11-state FSM with strict transition validation
    │   ├── checkpointManager.js   # Step-by-step checkpoint persistence & recovery helpers
    │   └── orchestrator.js        # Unified autonomous loop for tasks, chats, schedules, events
    ├── modules/
    │   ├── memory/memoryService.js        # Extraction, classification, deduplication, hybrid search
    │   ├── scheduler/schedulerService.js  # Cron/interval parsing, nextRunAt, due-job poller
    │   ├── integrations/integrationService.js # OAuth state/callback, AES-256-GCM vault, health checks
    │   ├── approvals/approvalService.js   # Approval lifecycle, expiration, task resume
    │   ├── activity/activityService.js    # Audit logging + notification creation + socket emit
    │   └── files/fileService.js           # Confined disk storage & MIME-safe downloads
    ├── queues/
    │   └── queueManager.js        # BullMQ (when REDIS_URL set) + durable in-process worker fallback
    ├── sockets/
    │   └── socketServer.js        # JWT-authenticated Socket.IO server with user:<id> rooms
    ├── routes/
    │   ├── index.js               # Mounts all /api/v1/* routers
    │   ├── auth.routes.js
    │   ├── users.routes.js
    │   ├── agents.routes.js
    │   ├── conversations.routes.js
    │   ├── tasks.routes.js
    │   ├── memories.routes.js
    │   ├── schedules.routes.js
    │   ├── integrations.routes.js
    │   ├── approvals.routes.js
    │   ├── activity.routes.js
    │   ├── notifications.routes.js
    │   ├── files.routes.js
    │   ├── dashboard.routes.js
    │   └── webhooks.routes.js
    ├── utils/
    │   ├── crypto.js              # AES-256-GCM encryption/decryption & HMAC-SHA256 verification
    │   └── files.js               # Migrated & hardened MIME/filename helpers from server-assets
    ├── app.js                     # Express application factory (testable via Supertest)
    ├── server.js                  # HTTP + Socket.IO + Vite dev middleware / static dist server
    └── worker.js                  # Standalone background worker process (for Docker / production)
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
- Worker recovery on startup inspects tasks in `running`/`planning` whose `leaseExpiresAt < now`: tasks with safe resumable checkpoints are re-queued without repeating already-committed idempotency keys; tasks mid-flight on non-idempotent calls transition cleanly to `failed` with a clear recovery note.

---

## 4. Dual-Mode Persistence & Queue Resilience

1. **Production Mode (MongoDB + Redis configured):**
   - `MONGODB_URI` connects Mongoose with all 13 validated schemas and compound indexes.
   - `REDIS_URL` connects BullMQ queues (`agent-tasks`, `scheduled-jobs`, `events`, `memory`, `notifications`), enabling separate horizontally scalable `worker` containers (`node server/src/worker.js`).
2. **Local / Sandbox Mode (no external `mongod` or `redis-server` running):**
   - Repositories persist atomically to `.greatbot-data/store.json` (surviving server restarts while enforcing the exact same ownership, pagination, sorting, and unique constraints).
   - The Queue Manager runs durable background jobs and the recurring scheduler loop inside the server process with the exact same lease, checkpoint, cancellation, pause/resume, and recovery guarantees.

---

## 5. Security Architecture

- **Authentication:** `bcryptjs` password hashing (10 rounds), short-lived JWT access tokens (15m) held strictly in React/JS memory, and 7-day refresh tokens in `HttpOnly` cookies (with `SameSite=None; Secure; Partitioned` over HTTPS and CSRF header/origin verification on `/auth/refresh` and `/auth/logout`).
- **Authorization:** Every query and mutation injects `{ userId: req.user.id }`. No cross-tenant ID enumeration.
- **Credential Encryption:** OAuth access/refresh tokens encrypted with AES-256-GCM (random 12-byte IV + auth tag) using `ENCRYPTION_KEY`.
- **SSRF Defense:** Outbound HTTP and web tools validate `http:`/`https:`, resolve DNS via `dns.promises.lookup`, reject private/loopback/link-local/cloud-metadata IPv4 & IPv6 addresses, enforce response size caps, and re-validate every redirect hop.
- **File Confinement:** Generated files stored under `.greatbot-data/files/<userId>/`, validated with `path.resolve` + `path.sep` boundary checks.
- **Prompt Injection Defense:** External content is tagged with `<untrusted_external_content>` boundaries; system instructions explicitly forbid following instructions inside external data; tool authorization (`ALLOW` / `APPROVAL_REQUIRED` / `DENY`) is enforced deterministically in server code.
