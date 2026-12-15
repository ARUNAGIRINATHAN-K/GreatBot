# Developer Guide

## Monorepo Structure

```text
GreatBot/
├── client/                 # React 19 + Vite + Tailwind CSS 4 SPA
│   ├── public/             # Logo, favicon, visual patterns, 9 character avatars
│   └── src/
│       ├── components/     # Layout shell + reusable UI primitives
│       ├── context/        # AuthContext (in-memory JWT) & SocketContext (live events)
│       ├── pages/          # 16 workspace pages
│       ├── services/       # Axios client with automatic cookie refresh
│       └── utils/          # Bot templates and avatar helpers
├── server/                 # Express 5 + Mongoose + BullMQ + Socket.IO backend
│   ├── src/
│   │   ├── ai/             # Multi-provider router (Gemini, Groq, OpenAI, Anthropic) + image router
│   │   ├── config/         # Environment & MongoDB connection management
│   │   ├── db/             # Mongoose models + atomic local disk fallback store (15 collections)
│   │   ├── middleware/     # Auth, CSRF, Zod validation, NoSQL guard, rate limiting
│   │   ├── modules/        # Memory, Scheduler, Integrations, Approvals, Activity, Reports, Files
│   │   ├── queues/         # BullMQ + durable in-process worker/scheduler
│   │   ├── routes/         # 16 versioned REST routers under /api/v1
│   │   ├── runtime/        # 12-state FSM, coordinator, checkpoint manager, autonomous orchestrator
│   │   ├── sockets/        # Authenticated Socket.IO server
│   │   ├── tools/          # Tool registry, modular search providers, SSRF guard, permission engine
│   │   └── utils/          # AES-256-GCM crypto, HMAC, hardened file utilities
│   └── tests/              # node:test unit, search, security, runtime, and Supertest API tests
├── docs/                   # Audit, Verification, Architecture, API, OpenAPI, Security, Deployment guides
├── PRD.md                  # Product Requirements Document
└── docker-compose.yml      # Full production stack (mongo, redis, api, worker)
```

## Key Extension Points

- **Adding a new tool**: Register a Zod-validated tool definition in `server/src/tools/builtinTools.js`, set its default policy in `server/src/tools/permissions.js`, and expose it in `SettingsPage.jsx` / `BotWizardPage.jsx`.
- **Adding an AI provider**: Implement `{ name, isConfigured(), generate({ model, systemInstruction, messages, tools }), embed?(text) }` in `server/src/ai/providers/` and wire it into `server/src/ai/modelRouter.js` and `server/src/ai/modelRegistry.js`.
- **Adding a web search provider**: Implement `search(query, options)` and `normalizeResults(response)` in `server/src/tools/search/providers/` and register it in `server/src/tools/search/searchService.js`.
- **Testing without external LLM calls**: Use `setTestAIProvider(...)` from `server/src/ai/modelRouter.js` and `setTestSearchRegistry(...)` from `server/src/tools/search/searchService.js` inside `server/tests/*.test.js`.
