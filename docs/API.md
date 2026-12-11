# GreatBot API Reference

Base URL: `/api/v1`

## Authentication & Security Headers

- **Access Token**: Short-lived JWT (`15m` default) passed via `Authorization: Bearer <token>`. Stored strictly in client JavaScript memory—never in `localStorage` or `sessionStorage`.
- **Refresh Cookie**: `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth` cookie used by `POST /api/v1/auth/refresh`.
- **CSRF Protection**: State-changing endpoints require `X-Requested-With: GreatBot-Client` (or same-origin header validation).
- **Webhook Verification**: `POST /api/v1/webhooks/:source` validates `X-GreatBot-Signature` (`sha256=<hmac-hex>`) using timing-safe comparison against `WEBHOOK_SECRET`.

## Health Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Liveness check returning service status, uptime, and uptime metrics |
| `GET` | `/ready` | Readiness check returning persistence mode (`mongodb` or `local-disk`), queue mode (`bullmq` or `in-process`), and configured AI providers |

## Core REST Resources

Full machine-readable contract: [`docs/openapi.yaml`](./openapi.yaml).

- **Auth**: `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`
- **Dashboard**: `GET /dashboard`
- **Users & Preferences**: `GET /users/profile`, `PATCH /users/profile`, `PATCH /users/preferences`, `POST /users/change-password`
- **Agents**: `GET /agents`, `POST /agents`, `GET /agents/:id`, `PATCH /agents/:id`, `DELETE /agents/:id`, `POST /agents/:id/chat`
- **Conversations**: `GET /conversations`, `GET /conversations/:id/messages`
- **Autonomous Tasks**: `GET /tasks`, `POST /tasks`, `GET /tasks/:id`, `POST /tasks/:id/pause`, `POST /tasks/:id/resume`, `POST /tasks/:id/cancel`, `POST /tasks/:id/retry`
- **Approvals**: `GET /approvals`, `POST /approvals/:id/approve`, `POST /approvals/:id/reject`
- **Long-Term Memory**: `GET /memories`, `GET /memories/search`, `POST /memories`, `PATCH /memories/:id`, `DELETE /memories/:id`
- **Schedules**: `GET /schedules`, `POST /schedules`, `POST /schedules/:id/toggle`, `POST /schedules/:id/run-now`, `DELETE /schedules/:id`
- **Integrations**: `GET /integrations`, `POST /integrations/:provider/connect`, `GET /integrations/:provider/callback`, `POST /integrations/:provider/test`, `DELETE /integrations/:provider`
- **Files & Reports**: `GET /files`, `POST /files`, `GET /files/:id/download`, `DELETE /files/:id`
- **Activity & Notifications**: `GET /activity`, `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`
- **Webhooks**: `POST /webhooks/:source`

## Socket.IO Events

Connect to `/socket.io` with `auth: { token: "<jwt-access-token>" }`. Authenticated sockets join isolated room `user:<userId>`.

- `task:updated` — Task state transitions (`queued`, `planning`, `running`, `waiting_approval`, `completed`, `failed`, `cancelled`, `paused`)
- `task:step` — Individual step logs appended to an active task
- `approval:created` / `approval:resolved` — Human approval lifecycle events
- `notification:created` — Proactive user notification pushed in real time
- `activity:created` — Real-time audit feed event
- `schedule:triggered` — Scheduled automation fired a new background task
