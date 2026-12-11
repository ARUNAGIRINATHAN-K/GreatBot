# Deployment Guide

## Production Docker Compose

GreatBot ships with `docker-compose.yml`, `server/Dockerfile`, and `client/Dockerfile` to run MongoDB, Redis, the Express/Socket.IO API server, and a dedicated BullMQ worker.

1. Build the frontend bundle before building the server image (or run a CI build step):
   ```bash
   npm install
   npm run build
   ```

2. Populate required production secrets in `.env`:
   - `JWT_ACCESS_SECRET` (64-char random hex)
   - `JWT_REFRESH_SECRET` (64-char random hex)
   - `ENCRYPTION_KEY` (64-char random hex for AES-256-GCM integration token encryption)
   - `WEBHOOK_SECRET` (random secret for HMAC-SHA256 webhook signatures)
   - At least one AI provider key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`)
   - `CLIENT_URL` set to your public HTTPS origin

3. Launch all services:
   ```bash
   docker compose up -d --build
   ```

4. Verify readiness:
   ```bash
   curl -s http://localhost:3000/health
   curl -s http://localhost:3000/ready
   ```

## Production Hardening Checklist

- Terminate TLS at your reverse proxy / load balancer and set `NODE_ENV=production` so `Secure` cookies and HSTS headers activate.
- Configure `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` or `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` only with HTTPS callback URLs.
- Mount persistent storage for MongoDB (`/data/db`), Redis (`/data`), and generated workspace files (`/app/.greatbot-data`).
- Scale `worker` replicas horizontally—worker leases and checkpoint recovery ensure safe crash handoff without duplicate side effects.
