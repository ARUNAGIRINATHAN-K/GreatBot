# Product Requirements Document (PRD) — GreatBot

**Version:** 1.0  
**Status:** Active Implementation  
**Product Category:** Always-On Personal AI Agent Platform  

---

## 1. Product Overview

### 1.1 Product Vision
GreatBot is an autonomous, always-on personal AI agent workspace where users configure persistent AI agents that remember context across sessions, execute multi-step objectives in the background, wake up on schedules or external events, interact with connected tools safely, and proactively surface progress and approval requests—without requiring the user to keep a browser tab open.

### 1.2 Problem Statement
Conventional chat interfaces are ephemeral and synchronous: when the user closes the tab, work stops; context is forgotten between conversations; external tool actions lack granular permission boundaries or human approval gates; and recurring research or monitoring responsibilities must be triggered manually every time.

### 1.3 Target Users
- **Knowledge Workers & Researchers** who delegate recurring web research, competitive tracking, and report generation.
- **Software Engineers & Builders** who automate documentation checks, API monitoring, technical specs, and GitHub workflows.
- **Founders & Operators** who need persistent assistants with long-term memory, scheduled briefings, and safe human-in-the-loop approvals before external side effects occur.

### 1.4 Core Value Proposition & Differentiation
- **Always-On Background Execution:** Tasks run durably in backend workers with MongoDB/persistent checkpoints, surviving browser closures and worker restarts.
- **Unified Runtime:** Chat-triggered actions, manual tasks, scheduled jobs, and webhook-triggered workflows all run through the exact same state machine, tool registry, and approval engine.
- **Transparent Memory:** Users inspect, search, edit, and delete four distinct memory tiers (working, episodic, semantic, procedural).
- **Safety by Default:** Three-level tool permissions (`ALLOW`, `APPROVAL_REQUIRED`, `DENY`), SSRF protection, encrypted OAuth storage, and prompt-injection isolation.

### 1.5 Current State vs. Target Product
- **Previously Implemented (Baseline):** React 19 + Tailwind CSS 4 dark-themed UI shell (`DashboardPage`, `BotsPage`, `BotWizardPage`, `BotChatPage`, `TasksPage`, `TaskDetailPage`, `FilesPage`, `LoginPage`), reusable UI component library, 9 avatar assets, and standalone helper utilities in `server-assets/assets.js`. All frontend views previously relied on static `DUMMY_*` arrays with no backend.
- **Target Implementation (This Release):** Full-stack Express + Socket.IO + Mongoose + BullMQ backend, durable local persistence/queue fallback for zero-external-infra execution, autonomous multi-step AI runtime, persistent memory engine, scheduler, integration framework, approval workflows, real-time updates, extended frontend workspace pages, automated test suite, and Docker deployment stack.

---

## 2. Functional Requirements

### Authentication & Accounts
- **FR-001:** Users must be able to register an account with name, email, and password (minimum 8 characters), with server-side `bcryptjs` password hashing.
- **FR-002:** Users must be able to log in, maintain authenticated sessions across reloads via secure refresh tokens and in-memory JWT access tokens, and log out.
- **FR-003:** Users must be able to view and update profile information, model preferences, memory settings, and notification preferences.

### Agent Management
- **FR-004:** Users must be able to create AI agents from templates or scratch with name, description, avatar, system instructions, model selection, enabled tools, tool permission policies, and memory settings.
- **FR-005:** Users must be able to list, inspect, edit, pause/activate, and delete their own AI agents.
- **FR-006:** Users must be able to configure per-tool permission overrides (`ALLOW`, `APPROVAL_REQUIRED`, `DENY`) on each agent.

### Persistent Conversations
- **FR-007:** Users must be able to start and continue persistent multi-turn conversations with any of their agents.
- **FR-008:** Conversations must persist user messages, assistant responses, tool calls, tool outputs, token usage, and generated file references.
- **FR-009:** Users must be able to escalate a chat request into a background autonomous task directly from the conversation view and see inline approval cards when an action requires confirmation.

### Autonomous Agent Runtime & Tasks
- **FR-010:** Users must be able to create background tasks assigned to an agent with an objective, detailed instructions, and priority.
- **FR-011:** The runtime must execute multi-step tasks through a validated 11-state machine (`idle`, `planning`, `queued`, `running`, `waiting_approval`, `waiting_input`, `sleeping`, `completed`, `failed`, `paused`, `cancelled`).
- **FR-012:** Tasks must run independently of browser sessions through background workers and persist step-by-step execution records (`TaskStep`) and resumable checkpoints.
- **FR-013:** Users must be able to cancel, pause, resume, retry, and delete tasks.
- **FR-014:** On worker startup, interrupted tasks with expired leases must be safely recovered or transitioned to a documented recovery/failed state without blindly re-executing non-idempotent external calls.

### Persistent Memory System
- **FR-015:** The system must support four memory categories: `working`, `episodic`, `semantic`, and `procedural`.
- **FR-016:** Completed conversations and tasks must run through a configurable memory extraction pipeline with classification, importance scoring, deduplication, and embedding generation (when an embedding provider is configured) or lexical vector indexing.
- **FR-017:** The runtime must retrieve relevant memories ranked by semantic/keyword relevance, recency, and importance before planning and responding.
- **FR-018:** Users must be able to search, filter by category, create, edit, inspect sources/confidence, and delete memories from the Memory UI.

### Tool Registry & File Management
- **FR-019:** All agent tools must conform to a standardized schema defining name, description, Zod input schema, category, permission level, timeout, and execution handler.
- **FR-020:** The system must provide built-in tools for web search, webpage navigation/extraction, approved HTTP requests, report/file generation, file reading, memory recall/save, and integration adapters.
- **FR-021:** Generated reports and files must be persisted safely on disk with database metadata, format filtering, authenticated downloads, and deletion.

### Scheduling & Event-Driven Execution
- **FR-022:** Users must be able to create one-time and recurring (cron/interval) scheduled jobs with timezone support, target agent, objective, and enable/disable controls.
- **FR-023:** A persistent background scheduler must track `nextRunAt`, wake the assigned agent on schedule, spawn a durable task, and record run history.
- **FR-024:** The backend must provide authenticated/signed webhook endpoints to trigger event-driven agent tasks.

### Application Integrations
- **FR-025:** The system must provide a provider-independent integration framework covering Gmail, Google Calendar, Google Drive, GitHub, and Generic HTTP APIs.
- **FR-026:** The integration layer must manage OAuth authorization URLs, callbacks, state validation, encrypted token storage at rest, connection health checks, and disconnect/revocation flows—clearly surfacing configuration requirements when external OAuth credentials are not set.

### Human Approvals, Activity & Notifications
- **FR-027:** Any tool call evaluated as `APPROVAL_REQUIRED` must pause task execution in `waiting_approval`, create an expiring `Approval` record, emit a real-time notification, and resume or fail cleanly upon user approval or rejection.
- **FR-028:** Every significant lifecycle event (task transitions, tool calls, approvals, schedules, memory updates, errors) must be recorded in `ActivityEvent` and streamed live via authenticated Socket.IO user rooms.
- **FR-029:** Users must receive proactive in-app notifications with unread counts, read/mark-all-read controls, and direct links to related tasks or approvals.

---

## 3. Non-Functional Requirements

| Category | Requirement & Proposed Target |
|---|---|
| **Security & Tenant Isolation** | 100% of protected endpoints validate JWT auth and scope every read/write query by authenticated `userId`. Cross-user access must return 404/403. |
| **SSRF Protection** | Outbound HTTP/web tools validate URL scheme (`http:`/`https:`), resolve DNS before connecting, block all loopback/private/link-local/metadata IPv4 & IPv6 ranges, and validate redirects. |
| **Secret Management** | Zero API keys or OAuth tokens exposed in frontend bundles or API responses. Integration tokens encrypted at rest using AES-256-GCM. |
| **Prompt Injection Defense** | External web/email/tool outputs are wrapped in explicit untrusted-data boundaries; permission/approval checks are enforced deterministically in server code outside the LLM. |
| **Reliability & Recovery** | Checkpoints saved after every execution step. Graceful shutdown releases worker leases cleanly. |
| **Performance (Proposed Targets)** | REST CRUD endpoints respond in <200ms p95 locally; Socket.IO status events broadcast within 100ms of state transition; bounded agent execution loops (configurable max steps, default 10, max 20). |
| **Observability** | Structured request/worker logging, `/health` and `/ready` endpoints, and live Activity feed. |
| **Accessibility & Responsiveness** | Keyboard-accessible modals/forms, native semantic HTML controls, clear contrast on dark theme, usable layouts from 390px mobile to 1440px+ desktop. |

---

## 4. Core User Journeys

1. **Registration & First Agent:** User registers on `/login` -> redirected to Dashboard -> navigates to `/bots/new` -> selects a template or configures custom tools & permissions -> saves agent -> agent persists in DB and appears on `/bots` and Dashboard.
2. **Persistent Chat & Task Escalation:** User opens `/bots/:id/chat` -> sends message -> backend retrieves relevant memories, invokes AI provider with authorized tools, persists messages, extracts new memories -> user can also click "Run as Background Task" to launch an autonomous objective.
3. **Always-On Background Execution:** User creates a task from Dashboard or `/tasks` -> backend enqueues job -> user closes or navigates away -> background worker executes steps, saves checkpoints, generates files, emits Socket.IO events -> user returns to `/tasks/:id` to inspect full timeline, markdown report, and downloadable files.
4. **Human Approval Flow:** Agent attempts an `APPROVAL_REQUIRED` tool (e.g., outbound POST/email/write action) -> task pauses in `waiting_approval` -> Notification + Approval card appear on Dashboard, Approvals banner, and Task Detail -> User clicks Approve (task resumes and completes) or Reject (step fails gracefully with audit log).
5. **Memory Control:** User visits `/memory` -> searches across semantic/episodic/procedural memories -> edits an inaccurate fact or deletes an unwanted entry -> future agent runs immediately reflect the updated memory.
6. **Recurring Schedules:** User visits `/schedules` -> creates a daily/hourly/interval job with timezone -> scheduler persists `nextRunAt` -> when due (or triggered manually via "Run Now"), worker creates and runs a task and notifies the user upon completion.
7. **Integrations:** User visits `/integrations` -> inspects Gmail, Google Calendar, Google Drive, GitHub, and Generic HTTP connectors -> sees configuration status, scopes, health checks, and connect/disconnect actions.

---

## 5. Product Modules

| Module | Responsibilities | Primary Dependencies |
|---|---|---|
| `auth` & `users` | Registration, login, JWT/refresh sessions, profile & preferences | `bcryptjs`, `jsonwebtoken`, `User` |
| `agents` | Agent CRUD, templates, tool & permission configuration | `Agent`, `ActivityEvent` |
| `conversations` | Persistent chats, message history, chat-to-task handoff | `Conversation`, `Message`, `runtime`, `memory` |
| `tasks` | Task CRUD, state transitions, cancel/pause/resume/retry | `Task`, `TaskStep`, `queues`, `runtime` |
| `runtime` | Orchestrator, planner, step executor, evaluator, state machine, checkpoints | `ai`, `tools`, `memory`, `approvals` |
| `tools` | Standardized tool registry, permission resolver, SSRF-safe web/HTTP/file/integration tools | `zod`, `dns`, `files`, `integrations` |
| `memory` | Extraction, classification, deduplication, embedding/keyword search, CRUD | `Memory`, `ai/embeddings` |
| `scheduler` | Cron/interval parser, `nextRunAt` calculation, background tick worker | `ScheduledJob`, `tasks`, `queues` |
| `integrations` | Provider registry, OAuth URL/callback flow, encrypted credential vault, health check | `Integration`, `crypto` |
| `approvals` | Approval queue, expiration, approve/reject resume triggers | `Approval`, `Task`, `notifications` |
| `activity` & `notifications` | Audit event stream, in-app notifications, Socket.IO broadcast | `ActivityEvent`, `Notification`, `sockets` |
| `files` | Confined disk file storage, metadata records, authenticated downloads | `GeneratedFile`, `mime-types` |

---

## 6. UI & UX Requirements

Preserve the existing GreatBot zinc-950/zinc-900 dark theme, `Plus Jakarta Sans` + `Inter` typography, `AppLayout` + `Sidebar` + `Header` shell, and all 9 character avatars.

- **Existing Pages (Upgraded to Live Backend):**
  - `/login` — Real sign-in & registration with validation and error feedback.
  - `/` (`DashboardPage`) — Live stats, Quick Task runner, Pending Approvals widget, Recent Tasks, Active Agents, Scheduled Jobs preview, Recent Notifications.
  - `/bots` (`BotsPage`) — Live agent grid with create, edit, pause/activate toggle, detail modal, delete.
  - `/bots/new` & `/bots/:id/edit` (`BotWizardPage`) — 2-step wizard with templates, avatar selector, model selector, tool toggles, and per-tool permission policy (`ALLOW` / `APPROVAL_REQUIRED` / `DENY`).
  - `/bots/:botId/chat` (`BotChatPage`) — Persistent multi-turn chat, live tool execution indicators, inline approval actions, "Run as Background Task" escalation, generated file downloads.
  - `/tasks` (`TasksPage`) — Live status filters (`all`, `running`, `waiting_approval`, `completed`, `failed`, `paused`), create modal, pause/resume/cancel/retry/delete actions, Socket.IO live updates.
  - `/tasks/:id` (`TaskDetailPage`) — Live execution banner, inline approval card when `waiting_approval`, pause/resume/cancel/retry controls, execution plan, step-by-step results, markdown output, downloadable generated files, execution timeline.
  - `/files` (`FilesPage`) — Real format filtering, authenticated file download, preview/delete.
- **New Workspace Pages:**
  - `/memory` (`MemoryPage`) — Search, category filters, create/edit/delete memories, source & importance badges.
  - `/schedules` (`SchedulesPage`) — Create one-time/recurring schedules, timezone picker, enable/disable toggle, Run Now trigger, next-run & last-run tracking.
  - `/integrations` (`IntegrationsPage`) — Gmail, Google Calendar, Google Drive, GitHub, and Generic HTTP API cards with real configuration status, scopes, health checks, connect/disconnect controls.
  - `/activity` (`ActivityPage`) — Live real-time event feed filterable by event type and agent.
  - `/notifications` (`NotificationsPage`) — Unread badge in sidebar, notification inbox, mark read / mark all read, direct links to tasks/approvals.
  - `/settings` (`SettingsPage`) — Profile details, default AI provider/model preference, memory extraction rules, default tool permission policies, notification preferences, active session security.

---

## 7. Data Architecture (13 Collections)

1. `users` — unique `email`, `passwordHash`, `preferences`, `status`.
2. `agents` — indexed `(userId, createdAt)`, `(userId, status)`.
3. `conversations` — indexed `(userId, agentId, updatedAt)`.
4. `messages` — indexed `(conversationId, createdAt)`, `(userId, createdAt)`.
5. `tasks` — indexed `(userId, status, createdAt)`, `(status, leaseExpiresAt)`.
6. `tasksteps` — indexed `(taskId, stepNumber)` unique.
7. `memories` — indexed `(userId, category, updatedAt)`, `(userId, agentId)`.
8. `scheduledjobs` — indexed `(enabled, nextRunAt)`, `(userId, createdAt)`.
9. `integrations` — unique `(userId, provider)`.
10. `approvals` — indexed `(userId, status, createdAt)`, `(taskId, status)`.
11. `activityevents` — indexed `(userId, createdAt)`, `(taskId, createdAt)`.
12. `notifications` — indexed `(userId, read, createdAt)`.
13. `generatedfiles` — indexed `(userId, format, createdAt)`, `(taskId)`.

---

## 8. API Requirements

All routes mounted under `/api/v1` (plus `/health` and `/ready` at root):
- `/api/v1/auth` — `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`
- `/api/v1/users` — `GET /profile`, `PATCH /profile`, `PATCH /preferences`, `POST /change-password`
- `/api/v1/agents` — `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `DELETE /:id`, `POST /:id/toggle`
- `/api/v1/conversations` — `GET /`, `POST /`, `GET /:id`, `DELETE /:id`, `POST /:id/messages`, `DELETE /:id/messages`
- `/api/v1/tasks` — `GET /`, `POST /`, `GET /:id`, `POST /:id/cancel`, `POST /:id/pause`, `POST /:id/resume`, `POST /:id/retry`, `DELETE /:id`
- `/api/v1/memories` — `GET /`, `POST /`, `GET /search`, `PATCH /:id`, `DELETE /:id`
- `/api/v1/schedules` — `GET /`, `POST /`, `PATCH /:id`, `POST /:id/toggle`, `POST /:id/run-now`, `DELETE /:id`
- `/api/v1/integrations` — `GET /`, `POST /:provider/connect`, `GET /:provider/callback`, `POST /:provider/test`, `DELETE /:provider`
- `/api/v1/approvals` — `GET /`, `POST /:id/approve`, `POST /:id/reject`
- `/api/v1/activity` — `GET /`
- `/api/v1/notifications` — `GET /`, `PATCH /:id/read`, `POST /read-all`
- `/api/v1/files` — `GET /`, `GET /:id/download`, `DELETE /:id`
- `/api/v1/dashboard` — `GET /`
- `/api/v1/webhooks/:agentId` — `POST /` (HMAC-SHA256 verified event trigger)

Real-time Socket.IO events (authenticated per-user rooms `user:<userId>`):
`task:updated`, `task:step`, `approval:created`, `approval:resolved`, `notification:created`, `activity:created`, `chat:chunk`, `schedule:triggered`.

---

## 9. Roadmap & Acceptance Criteria

### MVP (Implemented in This Delivery)
- Full-stack Express + Socket.IO + Mongoose/Persistent Store + BullMQ/Durable Worker backend.
- Complete auth, tenant isolation, SSRF protection, AES-256-GCM encryption, rate limiting.
- Multi-provider AI router (`@google/genai`, Groq, OpenAI, Anthropic), 11-state runtime, checkpoint recovery, tool registry, approval workflows.
- Persistent 4-tier memory system, recurring/one-time scheduler, webhook receiver, integration framework.
- All 14 frontend pages connected to live APIs + real-time Socket.IO updates.
- Automated unit, integration, and security tests + Docker Compose deployment stack + documentation.

### Post-MVP / Future Enhancements
- Distributed multi-region BullMQ worker autoscaling with MongoDB Atlas Vector Search (`$vectorSearch` native index).
- Full Playwright browser automation farm in isolated sandbox containers for authenticated third-party web flows.
- Live external push channels (Slack, Email SMTP digest, Web Push API).

### Acceptance Criteria
1. All `DUMMY_*` frontend data removed; every UI action hits live `/api/v1/*` endpoints.
2. Users can register, log in, create an agent, chat persistently, launch background tasks, pause/resume/cancel/retry tasks, approve/reject gated actions, manage memories, create recurring schedules, inspect integrations, and receive live notifications.
3. Automated backend, runtime, and security test suites pass, frontend production build succeeds, and live browser E2E verification succeeds with zero console errors.
