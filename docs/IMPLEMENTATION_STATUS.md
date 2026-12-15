# GreatBot — Web Search & Research Agent Implementation Status

**Last Updated:** 2026-12-11
**Scope:** Audit and overhaul of GreatBot's web-search provider architecture, fallback routing, honest research task-completion guards, real-time execution telemetry, frontend task diagnostics, and automated test verification.

---

## 1. Root Cause Audit Findings

Inspection of `server/src/tools/builtinTools.js`, `server/src/runtime/orchestrator.js`, `server/src/runtime/stateMachine.js`, and `client/src/pages/TaskDetailPage.jsx` revealed four compounding defects behind the zero-result DuckDuckGo loop and false `"I have completed your request."` responses:

1. **Wrong DuckDuckGo Endpoint:** `runSearchAdapter()` queried `https://api.duckduckgo.com/?format=json` — DuckDuckGo's Instant Answer (Wikipedia/infobox) endpoint rather than a general web search index. Multi-word research queries (e.g., `"daily walking improves sleep quality recent study 2024"`) routinely returned empty `AbstractText` and empty `RelatedTopics`.
2. **Silent HTTP Failure Swallowing & No Fallback:** `runSearchAdapter()` neither checked HTTP status codes (`403`/`429`/`5xx`/`202` bot challenges) from `safeFetch` nor attempted fallback providers when a provider failed or returned `0` results.
3. **Zero Results Treated as Successful Tool Execution:** `web_search` returned a successful tool result (`"Found 0 web results via duckduckgo..."`), allowing the agent to mark the step `completed` and retry rephrased queries repeatedly without a query cache or failure circuit breaker.
4. **Unconditional False Completion:**
   - In `executeSingleTask()` (`server/src/runtime/orchestrator.js`), tasks transitioned unconditionally to `completed` (`progress: 100`) whenever the LLM stopped calling tools, even when every web search returned `0` results.
   - In `executeChatTurn()` (`server/src/runtime/orchestrator.js`), exhausting the 5-step tool loop or receiving an empty final response fell back directly to `finalText || "I have completed your request."`.

---

## 2. Completed Work

### Modular Search-Provider Architecture (`server/src/tools/search/`)
- **`types.js`**: Standardized search result normalization (`title`, `url`, `snippet`, `source`, `publishedDate`, `retrievedAt`, `provider`), strict `http:`/`https:` URL validation, canonical URL deduplication (stripping `www.`, hashes, trailing slashes, and tracking query parameters), query normalization, and structured `SearchProviderError` codes (`NOT_CONFIGURED`, `TIMEOUT`, `HTTP_401`, `HTTP_403`, `HTTP_429`, `HTTP_5XX`, `BLOCKED_RESPONSE`, `INVALID_RESPONSE`, `EMPTY_RESULTS`, `NETWORK_ERROR`).
- **`providers.js`**: Implemented a shared `BaseSearchProvider` contract (`search`, `normalizeResults`, `handleErrors`, `isConfigured`) for:
  - **Tavily** (`TAVILY_API_KEY`)
  - **Brave Search** (`BRAVE_SEARCH_API_KEY`)
  - **Exa** (`EXA_API_KEY`)
  - **Serper** (`SERPER_API_KEY`)
  - **SearXNG** (`SEARXNG_BASE_URL` — optional self-hosted provider)
  - **DuckDuckGo** (`DUCKDUCKGO_ENABLED` — optional best-effort HTML search adapter with bot-challenge `202`/CAPTCHA detection and `uddg` redirect unwrapping; never assumes Instant Answer API provides full web search)
- **`searchService.js`**: Implemented configurable priority ordering (`SEARCH_PROVIDER`, `SEARCH_FALLBACK_PROVIDERS`), bounded exponential backoff + jitter retries on transient errors (`TIMEOUT`, `HTTP_429`, `HTTP_5XX`, `NETWORK_ERROR`), immediate fallback on `HTTP_401`/`HTTP_403`/`BLOCKED_RESPONSE`/`INVALID_RESPONSE`/`EMPTY_RESULTS`, per-run query deduplication cache, and structured telemetry event emission.
- **`server/src/config/env.js` & `.env.example`**: Added all search provider and timeout/retry environment variables strictly server-side (`process.env` only).

### Research Tools, Completion Guards & Real-Time Logs
- **`server/src/runtime/stateMachine.js` & `server/src/models/schemas.js`**: Added the `blocked` task state (with `BLOCKED -> QUEUED` retry transition) and `searchTelemetry` persistence on `Task`.
- **`server/src/tools/builtinTools.js`**: Replaced `runSearchAdapter` with `executeWebSearch` in `web_search` and `web_research`. Zero-result searches now throw structured errors instead of succeeding. Enforced verified citation filtering in `generate_report` so fabricated/unverified URLs are stripped and genuine retrieved `sourceReferences` are cited.
- **`server/src/runtime/orchestrator.js`**:
  - Added `evaluateResearchCompletion()` and `buildSearchTelemetry()`.
  - Tasks that attempt web search and retrieve `0` usable sources across all providers are forced into `blocked` (never `completed`, never `100%`, never `"I have completed your request."`) with full diagnostics and remediation guidance.
  - Chat mode (`executeChatTurn`) applies the same research completion guard and removes the blind `"I have completed your request."` fallback.
  - Added a 3-strike consecutive search failure circuit breaker to prevent unproductive search loops.
  - Emits granular execution timeline events: `search_started`, `provider_selected`, `search_completed`, `results_retrieved`, `search_failed`, `fallback_selected`, `page_extraction_started`, `page_extraction_completed`, `research_analysis_started`, and `report_generated`.
  - Appends clear `Research Notes & Limitations` disclosures when fallback providers or partial page extraction occurred.
- **`server/src/ai/prompts.js`**: Updated system prompts with strict anti-hallucination, anti-looping, and research-honesty rules.

### Frontend Transparency & UI (`client/src/`)
- **`StatusBadge.jsx`**: Added distinct amber `Blocked` status styling.
- **`TasksPage.jsx`**: Added `Blocked` status filter tab and enabled Retry on `blocked` tasks.
- **`TaskDetailPage.jsx`**:
  - Added amber **Research Task Blocked** banner with failure summary and Retry CTA.
  - Added **Research Notes & Fallback Disclosure** banner when partial limitations exist.
  - Added **Web Search & Provider Telemetry** card showing selected provider(s), query execution counts, verified source counts, fallback status, and per-provider failure details.
  - Enhanced **Verified Source References** with validated `http:`/`https:` clickable links, snippets, domains, providers, and dates.
  - Enhanced **Execution Timeline** with distinct icons for all search, fallback, extraction, analysis, and report events.

---

## 3. Verification & Automated Test Results

- **Full Test Suite (`NODE_ENV=test node --test server/tests/*.test.js`)**: **25 / 25 passing (0 failed)**
  - `server/tests/unit.test.js`: 7 / 7 passing
  - `server/tests/api.integration.test.js`: 4 / 4 passing
  - `server/tests/mvp.acceptance.test.js`: 4 / 4 passing
  - `server/tests/search.research.test.js`: **10 / 10 passing** covering:
    1. Successful search with normalized results across Tavily, Brave, Exa, SearXNG, and DuckDuckGo HTML
    2. Search returning zero results (treated as `EMPTY_RESULTS` failure)
    3. Provider timeout with bounded retry + backoff
    4. HTTP 403 (immediate fallback) and HTTP 429 (retry + backoff then fallback)
    5. Invalid search response (malformed JSON / invalid schema -> fallback)
    6. Fallback provider succeeding (`Tavily` -> `Brave Search`)
    7. All providers failing (aggregated diagnostic error across all attempts)
    8. Duplicate result removal (canonical URL deduplication, invalid URL rejection, per-run query caching)
    9. Research task & chat refusing false completion (transitions to `blocked`, rejects `"I have completed your request."`, supports retry recovery)
    10. Genuine citations in generated reports (strips fabricated URLs, cites verified retrieved URLs, emits all 10 execution events, discloses partial limitations)
- **Production Build & Lint**: `compile_applet` and `lint_applet` (`vite build`) succeeded with zero errors.
- **Live Browser Verification (Headless Chromium)**: Verified `/login`, account registration, `/tasks` (with `Blocked` filter), and `/tasks/:id` (with Blocked banner, Web Search & Provider Telemetry panel, Verified Source References, and Execution Timeline) with **0 console errors and 0 warnings**.

---

## 4. Remaining Limitations & Operational Notes

1. **Production Search API Key Required for Live Web Research:** DuckDuckGo is intentionally treated as an optional best-effort provider because datacenter/serverless IPs (such as Vercel or cloud hosts) frequently receive HTTP `202`/CAPTCHA bot challenges. For reliable live research in production, configure at least one primary search provider key in server environment variables (`TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, `EXA_API_KEY`, `SERPER_API_KEY`, or a self-hosted `SEARXNG_BASE_URL`).
2. **Self-Hosted SearXNG & SSRF Protection:** Outbound HTTP requests via `safeFetch` enforce SSRF protections that block private/loopback IP ranges (`127.0.0.1`, `10.0.0.0/8`, `192.168.0.0/16`, etc.). If deploying a self-hosted SearXNG instance, expose it behind a public HTTPS hostname with appropriate authentication/rate limiting rather than a private loopback address.
3. **Paywalled / Bot-Protected Source Pages:** Some publishers return HTTP `403` during `web_research` full-page extraction. In those cases, GreatBot falls back to the verified search-provider snippet and explicitly discloses the partial extraction limitation in `searchTelemetry.limitationNote` and the task output.
