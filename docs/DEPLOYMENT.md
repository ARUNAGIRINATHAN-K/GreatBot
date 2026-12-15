# Deployment Guide

## Vercel Multi-Service Deployment (`vercel.json`)

This repository is configured at the root with `vercel.json` using Vercel Services (`client` on Vite and `server` on Express via `server/src/vercel.js`).

- **Public routing**: `/api/(.*)`, `/health`, and `/ready` route to `server`; all other paths `/(.*)` route to `client` under one shared domain.
- **Local multi-service testing**: Run `vercel dev` from the repository root to run both services together with Vercel routing.
- **Required production environment variables on Vercel**:
  - `MONGODB_URI` (persistent database — required on Vercel since serverless `/tmp` storage is ephemeral)
  - `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, `WEBHOOK_SECRET`
  - At least one AI provider key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`)
  - Optional: `REDIS_URL` paired with a dedicated external worker process (`npm run worker`) for long-running BullMQ background jobs, plus `VITE_SOCKET_URL` if hosting a separate persistent Socket.IO server.

## Production Docker Compose

GreatBot ships with `docker-compose.yml`, `server/Dockerfile`, and `client/Dockerfile` to run MongoDB, Redis, the Express/Socket.IO API server, and a dedicated BullMQ worker.

1. Populate required production secrets in `.env` (copied from `.env.example`):
   - `JWT_ACCESS_SECRET` (64-char random hex)
   - `JWT_REFRESH_SECRET` (64-char random hex)
   - `ENCRYPTION_KEY` (64-char random hex for AES-256-GCM integration token encryption)
   - `WEBHOOK_SECRET` (random secret for HMAC-SHA256 webhook signatures)
   - At least one AI provider key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`)
   - Recommended for reliable web research: at least one search provider key (`TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, `EXA_API_KEY`, `SERPER_API_KEY`, or `SEARXNG_BASE_URL`)
   - `CLIENT_URL` set to your public HTTPS origin (plus optional `CORS_ALLOWED_ORIGINS`)

2. Launch all services (the multi-stage `server/Dockerfile` builds `client/dist` automatically, and `api` runs with `DISABLE_EMBEDDED_WORKER=true` while `worker` processes BullMQ jobs):
   ```bash
   docker compose up -d --build
   ```

3. Verify readiness:
   ```bash
   curl -s http://localhost:3000/health
   curl -s http://localhost:3000/ready
   ```

## Production Hardening Checklist

- Terminate TLS at your reverse proxy / load balancer and set `NODE_ENV=production` so `Secure` cookies and HSTS headers activate.
- Configure `CLIENT_URL` (and optional `CORS_ALLOWED_ORIGINS`) strictly to your trusted deployment origin(s).
- Configure `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` or `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` only with HTTPS callback URLs.
- Mount persistent storage for MongoDB (`/data/db`), Redis (`/data`), and generated workspace files (`/app/.greatbot-data`).
- Scale `worker` replicas horizontally—worker leases and checkpoint recovery ensure safe crash handoff without duplicate side effects.
