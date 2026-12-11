# Installation & Local Setup

## Prerequisites

- **Node.js 22+** (or Bun with Node 22 runtime)
- Optional for production-scale external persistence/queues:
  - **MongoDB 7+** (`MONGODB_URI`)
  - **Redis 7+** (`REDIS_URL`)

> **Zero-config local fallback**: When `MONGODB_URI` or `REDIS_URL` are omitted, GreatBot automatically runs with an atomic disk-backed document store (`.greatbot-data/store.json`) and an in-process background worker/scheduler loop so every feature works locally immediately.

## Quick Start

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Set at least one AI provider key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`) for live LLM reasoning.

3. **Start the full-stack server (API + Socket.IO + Vite React client on port 3000)**:
   ```bash
   npm run dev
   ```

4. **Run automated tests**:
   ```bash
   npm test
   ```

5. **Build the production frontend bundle**:
   ```bash
   npm run build
   ```

## Optional Dedicated Worker Process

When `REDIS_URL` and `MONGODB_URI` are configured, run the standalone BullMQ worker process alongside the API server:

```bash
npm run worker
```
