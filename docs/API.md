# GreatBot API Reference

Base URL: `/api/v1`

## Authentication & Security Headers

- **Access Token**: Short-lived JWT (`15m` default) passed via `Authorization: Bearer <token>`. Stored strictly in client JavaScript memory—never in `localStorage` or `sessionStorage`.
- **Refresh Cookie**: `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth` cookie used by `POST /api/v1/auth/refresh`.
- **CSRF Protection**: State-changing endpoints require `X-Requested-With: GreatBot-Client` (or same-origin header validation).
- **Webhook Verification**: `POST /api/v1/webhooks/:agentId` validates `X-GreatBot-Signature` (`sha256=<hmac-hex>`) using timing-safe comparison against `WEBHOOK_SECRET`.

## Health Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Liveness check returning service status and uptime metrics |
| `GET` | `/ready` | Readiness check returning persistence mode (`mongodb` or `local`), queue mode (`bullmq` or `in-process`), and configured AI providers |

## Core REST Resources

Full machine-readable contract: [`docs/openapi.yaml`](./openapi.yaml).

- **Auth**: `POST /auth/register`, `POST /auth/login`, `POST /auth/session`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`
- **Dashboard**: `GET /dashboard`
- **Users & Preferences**: `GET /users/profile`, `PATCH /users/profile`, `PATCH /users/preferences`, `POST /users/change-password`
- **Agents**: `GET /agents`, `POST /agents`, `GET /agents/:id`, `PATCH /agents/:id`, `POST /agents/:id/toggle`, `GET /agents/:id/activity`, `DELETE /agents/:id`
- **Conversations (Persistent + Streaming SSE)**:
  - `GET /conversations?q=...` — List and search conversations/messages across agents
  - `GET /conversations/agent/:agentId?q=...` — Load or search an agent's persistent conversation
  - `POST /conversations/agent/:agentId/messages` — Send a message with optional `attachmentIds`
  - `POST /conversations/agent/:agentId/messages/stream` — Server-Sent Events (SSE) streaming reply (`chunk`, `tool`, `done`, `error`)
  - `POST /conversations/agent/:agentId/escalate-task` — Launch a single or multi-agent background task directly from chat
  - `DELETE /conversations/agent/:agentId/messages` — Clear conversation history
- **Autonomous Tasks & Multi-Agent Coordination**:
  - `GET /tasks` — Filter by `status`, `agentId`, `parentTaskId`, `topLevelOnly`
  - `POST /tasks` — Create a single-agent task or a coordinated `multi_agent` parent objective with explicit/auto subtasks and `dependsOnKeys`
  - `GET /tasks/:id` — Full task detail including `steps`, `subtasks`, `parentTask`, `approvals`, `files`, and `sourceReferences`
  - `POST /tasks/:id/subtasks` — Add a child subtask to a parent objective
  - `PATCH /tasks/:id/reassign` — Reassign task ownership to another active agent with audit trail
  - `POST /tasks/:id/pause`, `POST /tasks/:id/resume`, `POST /tasks/:id/cancel`, `POST /tasks/:id/retry`, `DELETE /tasks/:id`
- **Structured Research Reports**:
  - `GET /reports?format=&folder=&agentId=&q=` — List and search structured reports
  - `POST /reports` — Generate a real downloadable report in `md`, `pdf`, `docx`, `html`, `csv`, or `json`
  - `GET /reports/:id`, `PATCH /reports/:id` (rename/folder/tags), `DELETE /reports/:id`
- **Files, Uploads & Dedicated Image Generation**:
  - `GET /files?format=&category=&folder=&q=` — List and filter managed files and generated images
  - `POST /files/upload` — Server-validated multipart or base64 upload (extension allowlist, magic-byte validation, 10MB cap)
  - `POST /files/generate-image` — Generate images via dedicated image adapters (`openai_images`, `gemini_images`, `stability`); rejects text-only models
  - `GET /files/:id/preview` — Authenticated inline preview (text/markdown/JSON/CSV or base64 image data URL)
  - `PATCH /files/:id` — Rename, move folder, update tags/category
  - `GET /files/:id/download`, `DELETE /files/:id`
- **Multi-Model Text & Image Registry**:
  - `GET /models` — Separate Text and Image provider/model capability catalog, server-side env configuration status, routing defaults, and usage stats
  - `PATCH /models/defaults` — Save user default text and image provider/model routing preferences
- **Approvals**: `GET /approvals`, `POST /approvals/:id/approve`, `POST /approvals/:id/reject`
- **Long-Term Memory**: `GET /memories`, `GET /memories/search`, `POST /memories`, `PATCH /memories/:id`, `DELETE /memories/:id`
- **Schedules**: `GET /schedules`, `POST /schedules`, `POST /schedules/:id/toggle`, `POST /schedules/:id/run-now`, `DELETE /schedules/:id`
- **Integrations**: `GET /integrations`, `POST /integrations/:provider/connect`, `GET /integrations/:provider/callback`, `POST /integrations/:provider/test`, `DELETE /integrations/:provider`
- **Activity & Notifications**:
  - `GET /activity?agentId=&taskId=&eventType=&status=&severity=&from=&to=` — Filterable execution audit log
  - `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`
- **Webhooks**: `POST /webhooks/:agentId`

## Socket.IO Events

Connect to `/socket.io` with `auth: { token: "<jwt-access-token>" }`. Authenticated sockets join isolated room `user:<userId>`.

- `task:updated` — Task and subtask state/progress transitions (`queued`, `planning`, `running`, `waiting_approval`, `blocked`, `completed`, `failed`, `cancelled`, `paused`)
- `task:step` — Individual step logs appended to an active task
- `approval:created` / `approval:resolved` — Human approval lifecycle events
- `notification:created` — Proactive user notification pushed in real time
- `activity:created` — Real-time structured audit event (with `agentId`, `parentTaskId`, `taskId`, `status`)
- `report:created` — Newly generated structured report notification
- `file:created` — Newly uploaded file or generated image notification
- `schedule:triggered` — Scheduled automation fired a new background task
