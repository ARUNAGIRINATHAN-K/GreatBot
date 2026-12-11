# Developer Guide

## Monorepo Structure

```text
GreatBot/
├── client/                 # React 19 + Vite + Tailwind CSS 4 SPA
│   ├── public/             # Logo, favicon, visual patterns, 9 character avatars
│   └── src/
│       ├── components/     # Layout shell + reusable UI primitives
│       ├── context/        # AuthContext (in-memory JWT) & SocketContext (live events)
│       ├── pages/          # 14 workspace pages
│       ├── services/       # Axios client with automatic cookie refresh
│       └── utils/          # Bot templates and avatar helpers
├── server/                 # Express 5 + Mongoose + BullMQ + Socket.IO backend
│   ├── src/
│   │   ├── ai/             # Multi-provider router (Gemini, Groq, OpenAI, Anthropic)
│   │   ├── config/         # Environment & MongoDB connection management
│   │   ├── db/             # Mongoose models + atomic local disk fallback store
│   │   ├── middleware/     # Auth, CSRF, Zod validation, NoSQL guard, rate limiting
│   │   ├── modules/        # Memory, Scheduler, Integrations, Approvals, Activity, Files
│   │   ├── queues/         # BullMQ + durable in-process worker/scheduler
│   │   ├── routes/         # 14 versioned REST routers under /api/v1
│   │   ├── runtime/        # 11-state FSM, checkpoint manager, autonomous orchestrator
│   │   ├── sockets/        # Authenticated Socket.IO server
│   │   ├── tools/          # Tool registry, SSRF guard, permission engine, built-in tools
│   │   └── utils/          # AES-256-GCM crypto, HMAC, hardened file utilities
│   └── tests/              # node:test unit, security, runtime, and Supertest API tests
├── docs/                   # Audit, Architecture, API, OpenAPI, Security, Deployment guides
├── PRD.md                  # Product Requirements Document
└── docker-compose.yml      # Full production stack (mongo, redis, api, worker)
```

## Key Extension Points

- **Adding a new tool**: Register a Zod-validated tool definition in `server/src/tools/builtinTools.js`, set its default policy in `server/src/tools/permissions.js`, and expose it in `SettingsPage.jsx` / `BotWizardPage.jsx`.
- **Adding an AI provider**: Implement the `{ completeChat, embedText }` interface in `server/src/ai/providers/` and wire it into `server/src/ai/modelRouter.js`.
- **Testing without external LLM calls**: Use `setTestAIProvider(...)` from `server/src/ai/modelRouter.js` inside `server/tests/*.test.js` to deterministically test multi-step planning, tool calls, approvals, and recovery.
