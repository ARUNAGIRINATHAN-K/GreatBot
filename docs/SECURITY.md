# Security Architecture & Safeguards

## Authentication & Session Security
- Passwords hashed with `bcryptjs` (cost 10).
- Access tokens are short-lived JWTs stored strictly in client JavaScript memory (never in `localStorage` or `sessionStorage`).
- Refresh tokens are stored in `HttpOnly`, `SameSite=Lax` cookies scoped to `/api/v1/auth` and validated against a per-user `tokenVersion` that rotates on password change.
- State-changing endpoints enforce `X-Requested-With: GreatBot-Client` / same-origin checks to mitigate CSRF.

## Tenant Isolation & Access Control
- Every query across agents, conversations, messages, tasks, steps, approvals, memories, schedules, integrations, files, notifications, and activity explicitly filters by authenticated `req.user.id`.
- Cross-tenant resource requests return `404` rather than leaking existence.
- Socket.IO handshakes verify JWT access tokens before joining `user:<userId>`.

## Input, Injection & File Safety
- All request bodies are validated with strict Zod schemas.
- Recursive request sanitizer rejects MongoDB operator keys (`$` prefixes and dotted paths) to prevent NoSQL operator injection.
- File storage normalizes filenames, blocks path traversal (`..`, null bytes, directory escape), enforces MIME/extension allowlists, and verifies ownership on download.

## Autonomous Tool & Network Safety
- **SSRF Protection (`server/src/tools/ssrfGuard.js`)**: Outbound HTTP/browser tools allow only `http:` / `https:`, resolve DNS hostnames, block loopback (`127.0.0.0/8`, `::1`), RFC1918 private ranges, link-local / cloud metadata IPs (`169.254.169.254`), and re-validate every HTTP redirect hop.
- **Human-in-the-Loop Approval Gate**: Sensitive actions (`http_mutate`, `delete_file`, `gmail_send`, `github_create_issue`) default to `APPROVAL_REQUIRED`, pausing task execution with a persisted approval record and idempotency guard until explicitly approved by the user.
- **Untrusted Content Framing**: External web pages, emails, and tool results are wrapped as untrusted data blocks in prompts to mitigate prompt injection.
- **Secret Encryption**: Integration OAuth and API tokens are encrypted at rest with AES-256-GCM (`server/src/utils/crypto.js`) and never returned in API responses.
- **Webhook Authenticity**: Incoming webhooks require HMAC-SHA256 `X-GreatBot-Signature` verification using timing-safe comparison.
