<div align="center">

<img src="client/public/logo.svg" width="220" alt="GreatBot logo">

# GreatBot

**Your Self-Hosted, Always-On AI Agent Platform**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](./docs/INSTALLATION.md)

![GreatBot Dashboard](<docs/main/GreatBot Dark SaaS Dashboard.png>)

![My Agents](<docs/main/My Agents.png>)

</div>

GreatBot turns an agent prompt into persistent work. Create specialized agents, chat with them, or delegate a goal as a durable task that can survive a browser close or worker restart.

## What it does

- **Runs durable tasks:** checkpointed execution, recovery, pause/resume, schedules, and signed webhooks.
- **Coordinates agents:** dependency-aware DAG workflows with cycle checks, bounded concurrency, and scoped handoffs.
- **Keeps useful context:** searchable working, episodic, semantic, and procedural memory.
- **Puts safety in code:** per-tool allow, approval, or deny policies; SSRF defenses; encrypted integration credentials.
- **Creates deliverables:** downloadable Markdown, PDF, DOCX, HTML, CSV, and JSON reports, plus dedicated image generation.
- **Fits your stack:** Gemini, Groq, OpenAI, and Anthropic for text; local disk and an in-process worker for zero-infrastructure development; MongoDB and Redis/BullMQ for scale.

## Multi  Provider AI Integration

Choose models according to your requirements rather than locking the platform to one provider.

**Text and tool-calling providers:**

- Google Gemini
- Groq
- OpenAI
- Anthropic Claude

**Image-generation providers:**

- OpenAI Images
- Gemini Images
- Stability AI

## Stack

<p>
  <img src="https://www.readmecodegen.com/api/social-icon?name=mongodb&size=96" width="55" alt="MongoDB" />
  &nbsp;&nbsp;
  <img src="https://www.readmecodegen.com/api/social-icon?name=express&size=96&color=%23ffffff" width="55" alt="Express" />
  &nbsp;&nbsp;
  <img src="https://www.readmecodegen.com/api/social-icon?name=react&size=96" width="55" alt="React" />
  &nbsp;&nbsp;
  <img src="https://www.readmecodegen.com/api/social-icon?name=nodejs&size=96" width="55" alt="Node.js" />
</p>


## Quick start

Requires Node.js 22 or newer.

    npm install
    cp .env.example .env
    npm run dev

Add at least one server-side AI provider key to `.env` for live model requests. Open **http://localhost:3000**, create an account, and make an agent. Local mode stores data under `.greatbot-data` and does not require MongoDB or Redis.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the API, web app, sockets, and local worker |
| `npm run build` | Build the production client |
| `npm test` | Run the Node.js test suite |
| `npm run worker` | Start a dedicated worker when using Redis/BullMQ |
| `docker compose up -d --build` | Start the production Docker stack |

## Deploy

For Docker Compose, build the client with `npm run build`, configure production secrets in `.env`, then run `docker compose up -d --build`.

Vercel requires persistent MongoDB. Long-running workers and persistent file storage need separately configured services. See the [deployment guide](./docs/DEPLOYMENT.md).

## Architecture

React/Vite client → Express API → shared agent runtime and worker → local or MongoDB persistence, local queue or Redis/BullMQ. The API also streams chats with SSE and sends live execution events with Socket.IO.

Text and image generation use separate provider registries and routers. Tool authorization and approval decisions are enforced by the server, outside the model.

## Documentation

- [Installation](./docs/INSTALLATION.md) · [API reference](./docs/API.md) · [OpenAPI spec](./docs/openapi.yaml)
- [Architecture](./docs/ARCHITECTURE.md) · [Security](./docs/SECURITY.md) · [Deployment](./docs/DEPLOYMENT.md)
- [Product requirements](./PRD.md)

## Contributing

Issues and pull requests are welcome. Keep provider credentials server-side, validate new API inputs, and scope data access to the authenticated user.

Released under the [MIT License](./LICENSE).
