# GreatBot — Always-On Personal AI Agent Platform

GreatBot is a full-stack autonomous AI agent workspace built with React 19, Tailwind CSS 4, Express 5, MongoDB (Mongoose), Redis (BullMQ), and Socket.IO. Unlike single-turn chatbots, GreatBot agents maintain 4-tier long-term memory, execute multi-step background tasks with checkpoint recovery, run on recurring schedules, connect to external tools safely, and pause for human approval before high-impact actions.

## Core Capabilities

- **Persistent Autonomous Agents**: Create, edit, and chat with custom agents configured with roles, system instructions, model routing, tools, and per-tool permission policies (`ALLOW`, `APPROVAL_REQUIRED`, `DENY`).
- **11-State Autonomous Runtime & Background Worker**: Multi-step task planning and execution (`queued`, `planning`, `running`, `waiting_approval`, `waiting_input`, `sleeping`, `paused`, `completed`, `failed`, `cancelled`) with worker leases, step checkpoints, and automatic stale-lease recovery after restarts.
- **Human-in-the-Loop Approvals**: Sensitive actions (mutating HTTP requests, deleting files, sending email, creating GitHub issues) pause cleanly and alert you in real time until approved or rejected.
- **4-Tier Long-Term Memory**: Semantic, episodic, procedural, and working memory with automatic extraction, deduplication, hybrid embedding + lexical + recency + importance retrieval, and full user CRUD.
- **Schedules & Event Triggers**: Cron, interval, and one-time scheduled automations plus HMAC-SHA256 verified webhooks.
- **Connected Applications**: Encrypted OAuth2 & HTTP API integration framework for Gmail, Google Calendar, Google Drive, GitHub, and Generic HTTP APIs—honestly surfacing required server env vars when unconfigured.
- **Real-Time Workspace**: Authenticated Socket.IO updates powering live task timelines, activity audit logs, and proactive notifications.

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`. Runs immediately with durable local disk storage and an in-process background worker, and automatically switches to MongoDB + BullMQ/Redis when `MONGODB_URI` and `REDIS_URL` are configured.

## Documentation

- [Product Requirements Document (`PRD.md`)](./PRD.md)
- [Initial Project Audit (`docs/PROJECT_AUDIT.md`)](./docs/PROJECT_AUDIT.md)
- [System Architecture (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
- [API Reference (`docs/API.md`)](./docs/API.md) & [OpenAPI 3.1 Spec (`docs/openapi.yaml`)](./docs/openapi.yaml)
- [Installation Guide (`docs/INSTALLATION.md`)](./docs/INSTALLATION.md)
- [Deployment Guide (`docs/DEPLOYMENT.md`)](./docs/DEPLOYMENT.md)
- [Security Architecture (`docs/SECURITY.md`)](./docs/SECURITY.md)
- [Developer Guide (`docs/DEVELOPMENT.md`)](./docs/DEVELOPMENT.md)
