# GreatBot — Final GitHub Release Checklist (`v1.0.0`)

Use this checklist immediately before pushing to a public GitHub repository and tagging `v1.0.0`.

---

## 1. Repository & Secrets Hygiene
- [x] `.gitignore` ignores `.env`, `.env.*` (except `.env.example`), `.greatbot-data/`, `node_modules/`, `client/dist/`, logs, and editor files.
- [x] `.env.example` contains only safe placeholder values—zero real API keys, tokens, or passwords.
- [x] Dead/boilerplate files removed (`server-assets/assets.js`, `client/README.md`).
- [x] Open-source governance files present: `LICENSE` (MIT), `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, and `.github/` issue/PR templates.
- [ ] **Local Git Pre-Push Check (Maintainer Action):** Before `git push`, confirm your local git history contains no `.env` or `.greatbot-data` commits (`git status` & `git log --all --full-history -- .env`).
- [ ] **Placeholder URLs (Maintainer Action):** Replace any `your-org/greatbot` placeholder clone/badge URLs in `README.md` or `SECURITY.md` with your real GitHub repository URL and security contact email.

## 2. Automated Testing & Build Verification
- [x] `npm test` passes all 31 tests across all 5 suites (`unit`, `api.integration`, `mvp.acceptance`, `search.research`, `security.audit`).
- [x] `npm run build` compiles the React 19 + Vite 8 production bundle with zero errors.
- [x] `bun audit` (or `npm audit`) reports **0 vulnerabilities** (`ws >= 8.23.0` override verified).
- [x] Headless browser smoke test verified `/login`, registration, dashboard, models, and tasks with 0 console/page errors.

## 3. Security Verification
- [x] Strict CORS & Socket.IO origin validation active (no wildcard `*.vercel.app` / `*.run.app`).
- [x] `POST /api/v1/auth/logout` revokes active refresh/access tokens via `tokenVersion` increment.
- [x] `POST /api/v1/users/change-password` revokes other devices and rotates the current session seamlessly.
- [x] Cross-tenant `agentId`/`taskId` ownership checks enforced on files, memories, and reports.
- [x] Regex metacharacters escaped on `GET /api/v1/activity?eventType=...`.
- [x] `LocalStore` dotted-path helpers block `__proto__`, `prototype`, and `constructor`.
- [x] SSRF protection active on outbound agent HTTP/search/browser requests.
- [x] No client-side API key forms or secrets exposed to the browser bundle.

## 4. Deployment & Fresh-Clone Verification
- [x] `server/Dockerfile` uses a multi-stage build (compiles `client/dist` automatically on a fresh clone).
- [x] `client/Dockerfile` includes `client/nginx.conf` SPA fallback (`try_files $uri $uri/ /index.html;`).
- [x] `docker-compose.yml` sets `DISABLE_EMBEDDED_WORKER: "true"` on `api`, enforces required secrets (`:?`), and forwards all AI, Image, Search, and CORS env vars.
- [x] `vercel.json` supports SPA rewrites and serverless Express routing.
- [ ] **Fresh-Clone Docker Smoke Test (Maintainer Action):** On a Docker-enabled host, run `cp .env.example .env` (set real secrets) and `docker compose up --build` to confirm containers boot and pass `/health`.
- [ ] **Live Provider Smoke Test (Maintainer Action):** Configure at least one live AI provider key (e.g., `GEMINI_API_KEY` or `GROQ_API_KEY`) and one live search key (e.g., `TAVILY_API_KEY` or `BRAVE_SEARCH_API_KEY`) and run one chat turn + one research task end-to-end.

## 5. Documentation Accuracy
- [x] `README.md`, `docs/API.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/DEVELOPMENT.md`, `docs/SECURITY.md`, and `docs/openapi.yaml` synchronized with actual code (12-state FSM, 15 collections, 15 tools, 16 routes, 6 search providers, 3 image providers, CORS allowlist).
- [x] `docs/PRE_RELEASE_AUDIT.md`, `docs/FEATURE_VERIFICATION.md`, `docs/SECURITY_AUDIT.md`, and `docs/IMPLEMENTATION_STATUS.md` published and transparent about partial features (Calendar/Drive tool adapters, single-node local disk mode, static `browser_navigate`).

## 6. Tagging & GitHub Release
- [ ] Push `main` branch and verify GitHub repository settings (branch protection, Dependabot alerts, secret scanning enabled).
- [ ] Create Git tag `v1.0.0` and publish GitHub Release using notes from `CHANGELOG.md`.
