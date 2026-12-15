# Contributing to GreatBot

Thank you for your interest in contributing to **GreatBot**!

## Development Setup

1. Fork the repository and clone your fork locally.
2. Ensure you are running **Node.js 22+**.
3. Install dependencies across the workspace:
   ```bash
   npm install
   ```
4. Copy the environment template and configure at least one AI provider key if testing live inference:
   ```bash
   cp .env.example .env
   ```
5. Start the full-stack development server (Express 5 API + Socket.IO + Vite React 19 UI + embedded worker):
   ```bash
   npm run dev
   ```

## Engineering & Security Standards

- **Keep secrets server-side**: Never add API key inputs to the browser UI, commit `.env` files, or expose secrets in client bundles.
- **Enforce tenant isolation**: Every new API route must use `requireAuth` (except explicit public/signed-webhook routes), validate inputs with Zod (`validateBody`), and scope database queries by `{ userId: req.user.id }`.
- **Gate sensitive tools**: Any new agent tool that mutates external state or deletes data must default to `PERMISSION.APPROVAL_REQUIRED` in `server/src/tools/permissions.js` and enforce SSRF protection via `safeFetch` / `validateOutboundUrl`.
- **Preserve honesty on failures**: Never mark tasks or searches as succeeded when providers fail or return zero usable results.
- **No mock data in production UI**: Keep all views wired to real REST/SSE/Socket.IO endpoints.

## Pull Request Checklist

Before opening a pull request, run:

```bash
npm test      # Runs all unit, integration, search, security, and MVP acceptance tests
npm run build # Verifies the React 19 + Tailwind CSS 4 production bundle
```

1. Keep PRs focused on a single feature, bug fix, or documentation improvement.
2. Add or update automated tests in `server/tests/` covering your change.
3. Update relevant documentation (`README.md`, `docs/API.md`, `docs/openapi.yaml`, etc.) when changing routes, tools, or environment variables.
4. Reference any related GitHub issues in your PR description.
