# Changelog

All notable changes to GreatBot are documented in this file.

## [1.0.0] — Pre-Release Readiness

### Added
- **Multi-Agent Platform**: Full CRUD, pause/resume, per-agent activity logs, templates, avatars, model configuration, tool toggles, and per-tool safety permissions.
- **Multi-Agent DAG Coordination**: Parent objectives, explicit or auto-planned subtasks, dependency resolution with cycle detection, bounded concurrency, scoped upstream context handoff, task reassignment, and cancellation.
- **Persistent Streaming Agent Chat**: Per-agent conversations with SSE streaming, message search, validated file attachments, memory recall, inline approval actions, and one-click task escalation.
- **Durable 12-State Autonomous Runtime**: State machine (`idle`, `planning`, `queued`, `running`, `waiting_approval`, `waiting_input`, `sleeping`, `paused`, `blocked`, `completed`, `failed`, `cancelled`), step checkpoints, worker leases, and crash recovery.
- **Modular Multi-Provider Web Search & Research**: Pluggable search adapters (Tavily, Brave Search, Exa, Serper, SearXNG, DuckDuckGo HTML fallback), bounded retries with backoff/jitter, URL canonicalization/deduplication, anti-hallucination citation filtering, and honest `blocked` state when search fails.
- **6-Format Structured Reports & Dedicated AI Images**: Exportable `md`, `pdf`, `docx`, `html`, `csv`, and `json` reports plus dedicated image adapters (`openai_images`, `gemini_images`, `stability`) strictly separated from text models.
- **4-Tier Long-Term Memory Engine**: Working, episodic, semantic, and procedural memory with automatic extraction, hash deduplication, and hybrid vector + lexical + recency ranking.
- **Scheduling, Approvals, Integrations & Webhooks**: Cron/interval/one-time schedules, human-in-the-loop approval workflows, encrypted OAuth/HTTP integration vault, and HMAC-SHA256 signed webhooks.
- **Pre-Release Security & Deployment Hardening**:
  - Removed blanket `*.vercel.app` and `*.run.app` CORS wildcards; added explicit `CORS_ALLOWED_ORIGINS` allowlist and strict Socket.IO origin verification.
  - Added refresh token revocation (`tokenVersion` increment) on `POST /api/v1/auth/logout` and seamless token rotation for current device on password change.
  - Added regex escaping on activity filters, prototype-pollution guards in `LocalStore`, cross-tenant `agentId`/`taskId` ownership validation, and resolved the `ws` High-severity DoS advisory via `ws >= 8.23.0`.
  - Converted `server/Dockerfile` to a self-contained multi-stage build, added `client/nginx.conf` for SPA routing, and forwarded all search/image/model env vars in `docker-compose.yml`.
  - Added `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, GitHub issue/PR templates, and full pre-release audit documentation.
