<div align="center">

# GreatBot

**Self-hosted autonomous AI agent runtime with multi-agent DAG coordination, 4-tier long-term memory, human-in-the-loop approvals, and durable background workers that keep running after you close the tab.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Build & Tests](https://img.shields.io/badge/tests-31%20passing-brightgreen.svg)](#cli-commands)
[![Version](https://img.shields.io/badge/version-1.0.0-informational.svg)](./package.json)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](./client/package.json)
[![Express 5](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)](./server/package.json)
[![MongoDB & Redis](https://img.shields.io/badge/MongoDB%20%2B%20BullMQ-Optional%20Locally-47A248?logo=mongodb&logoColor=white)](./docker-compose.yml)

<br />

<img src="./client/public/logo.svg" alt="GreatBot" width="140" />

</div>

---

## Why GreatBot?

Most AI chat interfaces stop working the moment you close a browser tab, forget context across sessions, and give you no safe boundary between read-only research and destructive external API calls.

| Conventional AI Chatbots | GreatBot |
| :--- | :--- |
| Work dies when the browser tab closes or refreshes | **Durable background workers** execute a 12-state task machine with step checkpoints and stale-lease recovery |
| Single stateless prompt window forgets preferences and prior runs | **4-tier memory engine** (working, episodic, semantic, procedural) extracts, deduplicates, and retrieves context automatically |
| Complex workflows require manual copy-pasting between prompts | **Multi-agent DAG coordinator** breaks parent objectives into dependent subtasks across specialized agents with cycle detection |
| Tools either run blindly with full access or are disabled completely | **Deterministic 3-level policy gate** (`ALLOW`, `APPROVAL_REQUIRED`, `DENY`) pauses high-impact tool calls until approved in real time |
| Heavy infrastructure required just to try locally | **Zero-infra local mode** starts in seconds using a disk-backed store and in-process worker, upgrading automatically to MongoDB + Redis/BullMQ when env vars are set |

---

## Key Features

- **Coordinate Multi-Agent DAGs Safely**: Assign parent objectives with explicit or auto-generated subtasks across specialized agents, enforce dependency ordering with circular-dependency rejection, pass scoped upstream outputs without leaking private agent permissions, and cap concurrency (`MAX_CONCURRENT_TASKS_PER_USER`, `MAX_SUBTASKS_PER_PARENT`, `MAX_DELEGATION_DEPTH`).
- **Run Always-On Background Workers**: Execute long-running tasks through a validated 12-state lifecycle (`idle`, `planning`, `queued`, `running`, `waiting_approval`, `waiting_input`, `sleeping`, `paused`, `blocked`, `completed`, `failed`, `cancelled`) backed by BullMQ/Redis or an in-process worker, with step-by-step checkpoints and automatic crash recovery on startup.
- **Enforce Deterministic Tool & Approval Policies**: Gate every tool invocation outside the LLM using per-agent overrides (`ALLOW`, `APPROVAL_REQUIRED`, `DENY`), SSRF-checked outbound HTTP/web extraction, prompt-injection data boundaries, and AES-256-GCM encrypted OAuth credential storage for Gmail, Google Calendar, Google Drive, GitHub, and custom HTTP APIs.
- **Stream Persistent Agent Chats & Trigger Automations**: Hold separate, searchable, SSE-streaming conversations with each agent (supporting validated file attachments and one-click task escalation), schedule cron/interval/one-time jobs, or fire background tasks via HMAC-SHA256 signed webhooks.
- **Generate 6-Format Reports & Dedicated AI Images**: Export structured reports directly to Markdown (`.md`), PDF (`.pdf` via `pdfkit`), Word (`.docx` via `docx`), sanitized HTML (`.html`), CSV (`.csv`), and JSON (`.json`), and route image generation strictly to dedicated image adapters (`openai_images`, `gemini_images`, `stability`)—never mixing image calls with text-only models.
- **Route Across Providers Without Vendor Lock-In**: Switch seamlessly between Gemini (`@google/genai`), Groq, OpenAI, and Anthropic for text/tool-calling—and Tavily, Brave Search, Exa, Serper, SearXNG, or DuckDuckGo HTML fallback for web research—with honest `blocked` handling when search yields no verifiable results and all API keys kept strictly in server environment variables.

---

## Quick Start (Under 60 Seconds)

GreatBot runs locally out of the box with no external database required. When `MONGODB_URI` and `REDIS_URL` are empty, it persists all 15 collections to `.greatbot-data/` and runs an embedded worker.

```bash
# 1. Clone the repository
git clone https://github.com/<your-org>/greatbot.git
cd greatbot

# 2. Install root, client, and server workspace dependencies
npm install

# 3. Create your local environment file
cp .env.example .env
# Optional: add at least one AI key (e.g., GEMINI_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, or ANTHROPIC_API_KEY)

# 4. Start the full-stack dev server (Express API + Socket.IO + Vite React UI + Worker)
npm run dev
```

Open **`http://localhost:3000`**, create an account, and launch your first agent.

### CLI Commands

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts `server/src/server.js` on port `3000` with Express API, Socket.IO, Vite SPA middleware, and embedded worker |
| `npm run worker` | Runs the standalone background worker (`server/src/worker.js`) for horizontally scaled BullMQ deployments |
| `npm run build` | Builds the React 19 + Tailwind CSS 4 production bundle in `client/dist` |
| `npm run start` | Runs the server (`NODE_ENV=production` or `SERVE_STATIC=true` serves `client/dist` directly) |
| `npm run test` | Executes all 31 automated unit, integration, search, security, and MVP acceptance tests via `node --test` |
| `docker compose up --build` | Boots `mongo:7`, `redis:7-alpine`, `api`, and a dedicated `worker` container (multi-stage build compiles `client/dist` automatically) |
| `vercel dev` | Runs the multi-service `client` (Vite) and `server` (Express) layout defined in `vercel.json` |

### Environment Variables

All secrets stay strictly server-side (zero API key inputs exist in the client UI). See [`.env.example`](./.env.example) for the complete template.

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` / `CLIENT_URL` / `CORS_ALLOWED_ORIGINS` | `3000` / `http://localhost:3000` / *(empty)* | HTTP port, primary origin, and optional comma-separated extra CORS/Socket.IO allowlist |
| `GREATBOT_DATA_DIR` | `.greatbot-data` | Local storage path for generated files, uploads, and local disk store |
| `MONGODB_URI` | *(empty — local disk fallback)* | MongoDB connection string for Mongoose persistence across all 15 collections |
| `REDIS_URL` | *(empty — in-process fallback)* | Redis URL enabling BullMQ distributed task & scheduler queues |
| `DISABLE_EMBEDDED_WORKER` | `false` | Set to `true` on API nodes when running dedicated `npm run worker` processes |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | *(dev fallback)* | Signing secrets for short-lived in-memory JWTs (`15m`) and HttpOnly refresh cookies (`7d`) |
| `ENCRYPTION_KEY` / `WEBHOOK_SECRET` | *(dev fallback)* | AES-256-GCM key for stored integration credentials; HMAC-SHA256 secret for inbound webhooks |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | `gemini-4-hydrogen` | Google Gemini text/tool-calling key and model (`GEMINI_EMBEDDING_MODEL=gemini-embedding-2`) |
| `GROQ_API_KEY` / `GROQ_MODEL` | `openai/gpt-oss-20b` | Groq inference provider credentials and default model |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | `gpt-4o-mini` | OpenAI text provider (also enables `OPENAI_IMAGE_MODEL=gpt-image-1`) |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | `claude-3-5-sonnet-latest` | Anthropic Claude text/tool-calling credentials and model |
| `STABILITY_API_KEY` / `STABILITY_IMAGE_MODEL` | `stable-image-core` | Stability AI dedicated image generation adapter (`GEMINI_IMAGE_MODEL=gemini-3.1-flash-lite-image`) |
| `SEARCH_PROVIDER` / `SEARCH_FALLBACK_PROVIDERS` | `auto` / `tavily,brave,exa,serper,searxng,duckduckgo` | Primary web search provider and fallback chain (`TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, `EXA_API_KEY`, `SERPER_API_KEY`, `SEARXNG_BASE_URL`, `DUCKDUCKGO_ENABLED`) |
| `MAX_CONCURRENT_TASKS_PER_USER` / `MAX_SUBTASKS_PER_PARENT` | `6` / `8` | Multi-agent resource bounds (`MAX_TASK_STEPS=12`, `MAX_DELEGATION_DEPTH=2`, `TASK_TIMEOUT_MS=600000`) |

---

## Usage & Code Examples

All state-changing API requests include the CSRF header `X-Requested-With: GreatBot-Client` and a short-lived `Authorization: Bearer <token>` access token (refresh tokens are managed via `HttpOnly` cookies on `/api/v1/auth`).

### 1. Launch a Multi-Agent Coordinated Objective with Dependencies

Create a parent objective where `writer-agent` automatically waits for `research-agent` to finish and receives its scoped summary as upstream context:

```bash
curl -X POST http://localhost:3000/api/v1/tasks \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "X-Requested-With: GreatBot-Client" \
  -H "Content-Type: application/json" \
  -d '{
    "agentId": "<lead-agent-id>",
    "title": "Q4 Competitor Landscape Brief",
    "objective": "Research top agent orchestration frameworks and compile an executive brief.",
    "priority": "high",
    "orchestrationMode": "multi_agent",
    "subtasks": [
      {
        "key": "research",
        "title": "Gather verified benchmarks",
        "objective": "Search official docs and extract pricing and runtime limits.",
        "agentId": "<research-agent-id>"
      },
      {
        "key": "synthesis",
        "title": "Draft executive report",
        "objective": "Synthesize findings into a structured decision brief.",
        "agentId": "<writer-agent-id>",
        "dependsOnKeys": ["research"]
      }
    ]
  }'
```

### 2. Stream a Persistent Agent Conversation (SSE)

```bash
curl -N -X POST "http://localhost:3000/api/v1/conversations/agent/<agent-id>/messages/stream" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "X-Requested-With: GreatBot-Client" \
  -H "Content-Type: application/json" \
  -d '{
    "content": "Summarize the attached spec and list open risks.",
    "attachmentIds": ["<uploaded-file-id>"]
  }'
```

### 3. Generate a Structured Report (PDF, DOCX, Markdown, HTML, CSV, JSON)

```bash
curl -X POST http://localhost:3000/api/v1/reports \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "X-Requested-With: GreatBot-Client" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Latency Audit Q4",
    "format": "pdf",
    "folder": "engineering",
    "executiveSummary": "P95 API latency remained under 150ms across all endpoints.",
    "tables": [{
      "title": "Endpoint Metrics",
      "headers": ["Route", "P95 (ms)", "Status"],
      "rows": [["/api/v1/tasks", 118, "Pass"], ["/api/v1/reports", 142, "Pass"]]
    }],
    "references": [{ "title": "API Reference", "url": "https://example.com/docs" }]
  }'
```

### 4. Trigger an Agent via HMAC-SHA256 Signed Webhook

```js
import crypto from "node:crypto";

const payload = {
  event: "deploy.failed",
  objective: "Inspect the latest failed build logs and draft a triage summary."
};
const body = JSON.stringify(payload);
const sig = crypto
  .createHmac("sha256", process.env.WEBHOOK_SECRET)
  .update(body)
  .digest("hex");

await fetch(`http://localhost:3000/api/v1/webhooks/${agentId}`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-GreatBot-Signature": `sha256=${sig}`
  },
  body
});
```

### 5. Subscribe to Real-Time Execution Events (Socket.IO)

```js
import { io } from "socket.io-client";

const socket = io("http://localhost:3000", {
  path: "/socket.io",
  auth: { token: accessToken }
});

socket.on("task:updated", (task) => console.log("Task state:", task.status, task.progress));
socket.on("approval:created", (approval) => console.log("Action awaiting approval:", approval.toolName));
socket.on("activity:created", (event) => console.log("Audit log:", event.eventType, event.description));
```

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph Client["React 19 + Tailwind CSS 4 SPA"]
        UI["Workspace Pages\n(Agents, Chat SSE, Tasks, Reports, Files, Models, Activity)"]
        SOCK_C["Socket.IO Client"]
    end

    subgraph API["Express 5 API + Socket.IO Server (server/src/server.js)"]
        ROUTES["REST Routes (/api/v1/*)\nJWT Auth · CSRF · Zod · Rate Limits"]
        SOCK_S["Authenticated User Rooms\n(user:<userId>)"]
        WH["Signed Webhooks\n(HMAC-SHA256)"]
    end

    subgraph Runtime["Shared Autonomous Runtime & Workers (server/src/worker.js)"]
        Q["Queue & Scheduler\n(BullMQ/Redis or In-Process)"]
        COORD["Multi-Agent DAG Coordinator\n(Cycle Guard · Bounded Concurrency)"]
        ORCH["12-State Orchestrator\n(Checkpoints · Leases · Approvals)"]
        MEM["4-Tier Memory Engine\n(Extract · Dedupe · Hybrid Rank)"]
        TOOLS["Tool Registry & Policy Gate\n(SSRF Guard · Search · Reports · Images)"]
    end

    subgraph External["Providers & Persistence"]
        DB[("MongoDB (15 Collections)\nor Local Disk Store")]
        FS[("Confined File Vault\n(.greatbot-data/files)")]
        LLM["Text LLMs\n(Gemini · Groq · OpenAI · Anthropic)"]
        IMG["Dedicated Image Adapters\n(OpenAI Images · Gemini Images · Stability)"]
        APPS["Integrations & Web\n(Tavily/Brave/Exa/Serper/SearXNG/DDG · Gmail · GitHub · HTTP)"]
    end

    UI -->|"REST + SSE"| ROUTES
    SOCK_C <-->|"Live Events"| SOCK_S
    WH --> Q
    ROUTES --> Q
    ROUTES --> DB
    ROUTES --> FS

    Q --> COORD
    COORD --> ORCH
    ORCH <--> MEM
    ORCH --> TOOLS
    ORCH -->|"State & Steps"| SOCK_S
    ORCH <--> DB

    TOOLS --> LLM
    TOOLS --> IMG
    TOOLS --> APPS
    TOOLS --> FS
```

### Repository Layout

```text
greatbot/
├── client/                 # React 19 + Vite 8 + Tailwind CSS 4 frontend (16 workspace views)
├── server/
│   ├── src/
│   │   ├── ai/             # Centralized text/image model registry, text router, image router, embeddings
│   │   ├── config/         # Typed env loader, MongoDB/local-disk persistence switch
│   │   ├── db/             # Unified repository abstraction across all 15 collections
│   │   ├── middleware/     # JWT auth, CSRF, Zod validation, rate limits, NoSQL sanitization
│   │   ├── modules/        # Activity, approvals, files, integrations, memory, reports, scheduler
│   │   ├── queues/         # BullMQ + Redis queues with automatic in-process fallback
│   │   ├── routes/         # 16 Express v5 route modules mounted under /api/v1
│   │   ├── runtime/        # 12-state machine, orchestrator, multi-agent coordinator, checkpoints
│   │   ├── sockets/        # JWT-authenticated Socket.IO server with strict origin validation
│   │   ├── tools/          # 15 built-in tools (web search/research, browser, reports, images, HTTP, integrations) + policy gate
│   │   ├── server.js       # Main API + Socket.IO + Vite/static entrypoint
│   │   ├── worker.js       # Standalone background worker entrypoint
│   │   └── vercel.js       # Serverless Express entrypoint for Vercel Services
│   └── tests/              # Unit, integration, security, search/research, and MVP acceptance suites (node:test)
├── docs/                   # API, architecture, security, deployment, OpenAPI, and pre-release audit docs
├── docker-compose.yml      # Full production stack (MongoDB 7, Redis 7, API, Worker)
└── vercel.json             # Multi-service Vercel deployment (client + server)
```

---

## Roadmap & Contributing

### Roadmap

*(Tracked from planned post-MVP architectural extensions in [`PRD.md`](./PRD.md) and [`docs/IMPLEMENTATION_STATUS.md`](./docs/IMPLEMENTATION_STATUS.md); there are currently no unresolved `TODO`/`FIXME` items in the codebase.)*

- [ ] Executable Google Calendar (`calendar_list`, `calendar_create_event`) and Google Drive (`drive_search`) tool adapters (OAuth plumbing and policy definitions are already in place)
- [ ] Redis/database-backed OAuth state store and webhook replay-window protection for multi-instance deployments
- [ ] Native MongoDB Atlas `$vectorSearch` index integration for large-scale semantic memory recall
- [ ] Sandboxed remote Playwright browser farm for authenticated multi-page web automation
- [ ] Outbound notification channels (Slack webhooks, SMTP email digests, Web Push API)

### Contributing

Contributions, bug reports, and new tool/provider adapters are welcome. Please read [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`SECURITY.md`](./SECURITY.md) before opening a PR.

1. **Fork & Branch**: Fork the repository and create a topic branch from `main` (`git checkout -b feat/your-feature`).
2. **Develop Locally**: Run `npm install`, copy `.env.example` to `.env`, and start the stack with `npm run dev`.
3. **Keep Secrets Server-Side**: Never commit `.env` files, API keys, or client-side credential forms. All new endpoints must enforce `requireAuth`, `userId` scoping, and Zod input validation.
4. **Verify Before Opening a PR**:
   ```bash
   npm test       # Runs all unit, integration, security, search, and acceptance tests (31 tests)
   npm run build  # Verifies the React production bundle compiles cleanly
   ```
5. **Open a Pull Request**: Describe the problem solved, include test coverage for new routes/tools/runtime behavior, and reference any related issues.

### Additional Documentation

- [API Reference (`docs/API.md`)](./docs/API.md) & [OpenAPI 3.1 Spec (`docs/openapi.yaml`)](./docs/openapi.yaml)
- [System Architecture (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
- [Security Architecture (`docs/SECURITY.md`)](./docs/SECURITY.md) & [Security Policy (`SECURITY.md`)](./SECURITY.md)
- [Deployment Guide (`docs/DEPLOYMENT.md`)](./docs/DEPLOYMENT.md) & [Development Guide (`docs/DEVELOPMENT.md`)](./docs/DEVELOPMENT.md)
- [Pre-Release Audit (`docs/PRE_RELEASE_AUDIT.md`)](./docs/PRE_RELEASE_AUDIT.md) | [Feature Verification (`docs/FEATURE_VERIFICATION.md`)](./docs/FEATURE_VERIFICATION.md) | [Security Audit (`docs/SECURITY_AUDIT.md`)](./docs/SECURITY_AUDIT.md) | [Release Checklist (`docs/RELEASE_CHECKLIST.md`)](./docs/RELEASE_CHECKLIST.md)
- [Implementation Status (`docs/IMPLEMENTATION_STATUS.md`)](./docs/IMPLEMENTATION_STATUS.md) & [Changelog (`CHANGELOG.md`)](./CHANGELOG.md)

---

Licensed under the [MIT License](./LICENSE).
