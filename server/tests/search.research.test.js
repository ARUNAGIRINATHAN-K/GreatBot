import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

import { createApp } from "../src/app.js";
import { resetLocalStore } from "../src/config/database.js";
import { setTestAIProvider } from "../src/ai/modelRouter.js";
import { setTestPageFetcher } from "../src/tools/builtinTools.js";
import {
    TavilySearchProvider,
    BraveSearchProvider,
    ExaSearchProvider,
    SearXNGSearchProvider,
    DuckDuckGoSearchProvider,
} from "../src/tools/search/providers.js";
import { executeWebSearch, setTestSearchProviders } from "../src/tools/search/searchService.js";
import { SEARCH_ERROR_CODES, deduplicateSearchResults, normalizeSearchResult } from "../src/tools/search/types.js";
import { STATES } from "../src/runtime/stateMachine.js";

const CSRF = { "X-Requested-With": "GreatBot-Client" };
const instantSleep = async () => {};

async function registerUser(app, email) {
    const res = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "Research Tester", email, password: "Password123!" });
    assert.equal(res.status, 201);
    return { token: res.body.accessToken, user: res.body.user };
}

async function createResearchAgent(app, token) {
    const res = await request(app)
        .post("/api/v1/agents")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            name: "Sleep Research Analyst",
            description: "Evidence-based health researcher",
            instructions: "Research scientific studies and generate cited reports.",
            enabledTools: {
                webSearch: true,
                browserAutomation: true,
                reportGeneration: true,
                memoryTools: true,
            },
        });
    assert.equal(res.status, 201);
    return res.body.agent;
}

async function waitForTaskStatus(app, token, taskId, expectedStatuses, timeoutMs = 6000) {
    const targets = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const res = await request(app)
            .get(`/api/v1/tasks/${taskId}`)
            .set("Authorization", `Bearer ${token}`);
        if (res.status === 200 && targets.includes(res.body.task.status)) {
            return res.body;
        }
        await new Promise((r) => setTimeout(r, 30));
    }
    const last = await request(app).get(`/api/v1/tasks/${taskId}`).set("Authorization", `Bearer ${token}`);
    throw new Error(
        `Timed out waiting for task ${taskId} to reach ${targets.join("|")}; status=${last.body?.task?.status}, error=${last.body?.task?.error}`
    );
}

test.beforeEach(() => {
    resetLocalStore(null);
    setTestAIProvider(null);
    setTestSearchProviders(null);
    setTestPageFetcher(null);
});

test.after(() => {
    setTestAIProvider(null);
    setTestSearchProviders(null);
    setTestPageFetcher(null);
});

// 1. Successful search with standardized results across providers
test("Search-1: Successful search normalizes results across Tavily, Brave, Exa, SearXNG, and DuckDuckGo HTML", async () => {
    const events = [];
    const tavily = new TavilySearchProvider(() => "test-tavily-key");
    const mockHttp = async () => ({
        status: 200,
        ok: true,
        text: JSON.stringify({
            results: [
                {
                    title: "Daily Walking and Sleep Quality: 2024 Cohort Study",
                    url: "https://pubmed.ncbi.nlm.nih.gov/38123456/",
                    content: "Participants averaging 8,000 daily steps experienced significant improvements in sleep efficiency.",
                    published_date: "2024-03-14",
                },
                {
                    title: "Brisk Walking Reduces Sleep Onset Latency",
                    url: "https://www.sleepfoundation.org/physical-activity/walking-and-sleep",
                    content: "Regular daytime walking is linked to deeper slow-wave sleep.",
                    published_date: "2024-01-10",
                },
            ],
        }),
    });

    const outcome = await executeWebSearch("daily walking improves sleep quality recent study 2024", {
        providers: [tavily],
        httpClient: mockHttp,
        sleepFn: instantSleep,
        onEvent: (ev) => events.push(ev),
    });

    assert.equal(outcome.ok, true);
    assert.equal(outcome.provider, "tavily");
    assert.equal(outcome.fallbackUsed, false);
    assert.equal(outcome.results.length, 2);

    const first = outcome.results[0];
    assert.equal(first.title, "Daily Walking and Sleep Quality: 2024 Cohort Study");
    assert.equal(first.url, "https://pubmed.ncbi.nlm.nih.gov/38123456/");
    assert.match(first.snippet, /8,000 daily steps/);
    assert.equal(first.source, "pubmed.ncbi.nlm.nih.gov");
    assert.ok(first.publishedDate.startsWith("2024-03-14"));
    assert.ok(first.retrievedAt);
    assert.equal(first.provider, "tavily");

    const types = events.map((e) => e.type);
    assert.deepEqual(types, ["search_started", "provider_selected", "search_completed", "results_retrieved"]);

    // Verify Exa, SearXNG, and DuckDuckGo HTML normalization contracts too
    const exa = new ExaSearchProvider(() => "test-exa-key");
    const exaRes = await exa.search("walking sleep", {
        httpClient: async () => ({
            status: 200,
            ok: true,
            text: JSON.stringify({
                results: [
                    {
                        title: "Exa Sleep Paper",
                        url: "https://academic.oup.com/sleep/article/123",
                        highlights: ["Daily moderate walking improved PSQI scores by 22%."],
                        publishedDate: "2024-05-01T00:00:00Z",
                    },
                ],
            }),
        }),
    });
    assert.equal(exaRes.results[0].provider, "exa");
    assert.equal(exaRes.results[0].source, "academic.oup.com");

    const searx = new SearXNGSearchProvider(() => "https://search.example.org");
    const searxRes = await searx.search("walking sleep", {
        httpClient: async () => ({
            status: 200,
            ok: true,
            text: JSON.stringify({
                results: [
                    {
                        title: "SearXNG Study",
                        url: "https://bmjopen.bmj.com/content/14/2/e077123",
                        content: "Walking 30 minutes daily correlates with lower insomnia severity.",
                    },
                ],
            }),
        }),
    });
    assert.equal(searxRes.results[0].provider, "searxng");

    const ddg = new DuckDuckGoSearchProvider(() => true);
    const ddgRes = await ddg.search("walking sleep", {
        httpClient: async () => ({
            status: 200,
            ok: true,
            text: `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnih.gov%2Fwalking-sleep">NIH Walking Sleep Review</a><a class="result__snippet">Systematic review of daily walking interventions.</a></div>`,
        }),
    });
    assert.equal(ddgRes.results[0].url, "https://nih.gov/walking-sleep");
    assert.equal(ddgRes.results[0].provider, "duckduckgo");
});

// 2. Search returning zero results
test("Search-2: Zero search results are treated as provider failure, never as a successful search", async () => {
    const tavily = new TavilySearchProvider(() => "test-tavily-key");
    const outcome = await executeWebSearch("nonexistent obscure query xyz", {
        providers: [tavily],
        httpClient: async () => ({
            status: 200,
            ok: true,
            text: JSON.stringify({ results: [] }),
        }),
        sleepFn: instantSleep,
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.results.length, 0);
    assert.equal(outcome.error.code, SEARCH_ERROR_CODES.EMPTY_RESULTS);
    assert.match(outcome.error.message, /All search providers failed/i);
});

// 3. Provider timeout with bounded retries
test("Search-3: Provider timeout triggers bounded retries with backoff then reports TIMEOUT", async () => {
    let callCount = 0;
    const sleepCalls = [];
    const tavily = new TavilySearchProvider(() => "test-tavily-key");

    const outcome = await executeWebSearch("walking sleep study", {
        providers: [tavily],
        maxRetries: 2,
        sleepFn: async (ms) => {
            sleepCalls.push(ms);
        },
        httpClient: async () => {
            callCount += 1;
            const err = new Error("The operation was aborted due to timeout");
            err.name = "TimeoutError";
            throw err;
        },
    });

    assert.equal(outcome.ok, false);
    assert.equal(callCount, 2, "Should retry once on timeout up to maxRetries=2");
    assert.equal(sleepCalls.length, 1, "Should sleep with backoff between retries");
    assert.equal(outcome.error.code, SEARCH_ERROR_CODES.TIMEOUT);
    assert.equal(outcome.attempts.length, 2);
});

// 4. HTTP 403 (immediate fallback, no retry) and HTTP 429 (retry then fallback)
test("Search-4: HTTP 403 fails immediately without retries while HTTP 429 retries with backoff", async () => {
    let braveCalls = 0;
    let exaCalls = 0;
    const brave = new BraveSearchProvider(() => "test-brave-key");
    const exa = new ExaSearchProvider(() => "test-exa-key");

    const outcome = await executeWebSearch("walking sleep meta-analysis", {
        providers: [brave, exa],
        maxRetries: 2,
        sleepFn: instantSleep,
        httpClient: async (url) => {
            if (url.includes("brave.com")) {
                braveCalls += 1;
                return { status: 403, ok: false, text: "Forbidden" };
            }
            exaCalls += 1;
            return { status: 429, ok: false, text: "Too Many Requests" };
        },
    });

    assert.equal(outcome.ok, false);
    assert.equal(braveCalls, 1, "HTTP 403 should not be retried — fall back immediately");
    assert.equal(exaCalls, 2, "HTTP 429 should be retried up to maxRetries");
    assert.equal(outcome.attempts[0].code, SEARCH_ERROR_CODES.HTTP_403);
    assert.equal(outcome.attempts[1].code, SEARCH_ERROR_CODES.HTTP_429);
    assert.equal(outcome.attempts[2].code, SEARCH_ERROR_CODES.HTTP_429);
});

// 5. Invalid search response
test("Search-5: Invalid JSON or malformed payload is caught as INVALID_RESPONSE and triggers fallback", async () => {
    const tavily = new TavilySearchProvider(() => "test-tavily-key");
    const brave = new BraveSearchProvider(() => "test-brave-key");

    const outcome = await executeWebSearch("walking sleep quality", {
        providers: [tavily, brave],
        maxRetries: 2,
        sleepFn: instantSleep,
        httpClient: async (url) => {
            if (url.includes("tavily.com")) {
                return { status: 200, ok: true, text: "<html>Not JSON</html>" };
            }
            return { status: 200, ok: true, text: JSON.stringify({ unexpected: "shape" }) };
        },
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.attempts[0].code, SEARCH_ERROR_CODES.INVALID_RESPONSE);
    assert.equal(outcome.attempts[1].code, SEARCH_ERROR_CODES.INVALID_RESPONSE);
});

// 6. Fallback provider succeeding
test("Search-6: Fallback provider succeeds after primary provider fails and emits fallback_selected", async () => {
    const events = [];
    const tavily = new TavilySearchProvider(() => "test-tavily-key");
    const brave = new BraveSearchProvider(() => "test-brave-key");

    const outcome = await executeWebSearch("daily walking improves sleep quality 2024", {
        providers: [tavily, brave],
        maxRetries: 1,
        sleepFn: instantSleep,
        onEvent: (ev) => events.push(ev),
        httpClient: async (url) => {
            if (url.includes("tavily.com")) {
                return { status: 429, ok: false, text: "Rate limit exceeded" };
            }
            return {
                status: 200,
                ok: true,
                text: JSON.stringify({
                    web: {
                        results: [
                            {
                                title: "Sleep Health Journal — Walking Study 2024",
                                url: "https://www.sleephealthjournal.org/article/S2352-7218(24)00012-3",
                                description: "Daily step counts above 7,500 improved subjective sleep quality.",
                                page_age: "2024-06-01T00:00:00Z",
                            },
                        ],
                    },
                }),
            };
        },
    });

    assert.equal(outcome.ok, true);
    assert.equal(outcome.provider, "brave");
    assert.equal(outcome.fallbackUsed, true);
    assert.deepEqual(outcome.providersTried, ["tavily", "brave"]);
    assert.equal(outcome.results.length, 1);
    assert.match(outcome.partialLimitations, /fallback provider Brave Search/i);

    const types = events.map((e) => e.type);
    assert.ok(types.includes("provider_selected"));
    assert.ok(types.includes("search_failed"));
    assert.ok(types.includes("fallback_selected"));
    assert.ok(types.includes("search_completed"));
    assert.ok(types.includes("results_retrieved"));
});

// 7. All providers failing
test("Search-7: All providers failing returns structured aggregated error with all attempts", async () => {
    const tavily = new TavilySearchProvider(() => "test-tavily-key");
    const brave = new BraveSearchProvider(() => "test-brave-key");
    const ddg = new DuckDuckGoSearchProvider(() => true);

    const outcome = await executeWebSearch("daily walking sleep study 2024", {
        providers: [tavily, brave, ddg],
        maxRetries: 1,
        sleepFn: instantSleep,
        httpClient: async (url) => {
            if (url.includes("tavily.com")) return { status: 403, ok: false, text: "Forbidden" };
            if (url.includes("brave.com")) return { status: 503, ok: false, text: "Service Unavailable" };
            return { status: 202, ok: true, text: "<div class='anomaly-modal'>Unfortunately, bots use DuckDuckGo too</div>" };
        },
    });

    assert.equal(outcome.ok, false);
    assert.deepEqual(outcome.providersTried, ["tavily", "brave", "duckduckgo"]);
    assert.equal(outcome.attempts.length, 3);
    assert.equal(outcome.attempts[2].code, SEARCH_ERROR_CODES.BLOCKED_RESPONSE);
    assert.match(outcome.error.message, /Tavily.*Brave Search.*DuckDuckGo/i);
});

// 8. Duplicate result removal, invalid URL rejection, and query deduplication
test("Search-8: Deduplicates canonical URLs, rejects invalid URLs, and caches duplicate queries within a run", async () => {
    const rawItems = [
        normalizeSearchResult(
            {
                title: "Study A",
                url: "https://www.nih.gov/sleep-study/?utm_source=twitter#top",
                snippet: "",
            },
            "tavily"
        ),
        normalizeSearchResult(
            {
                title: "Study A Duplicate",
                url: "https://nih.gov/sleep-study",
                snippet: "Richer snippet merged from duplicate.",
                publishedDate: "2024-04-01",
            },
            "tavily"
        ),
        normalizeSearchResult(
            {
                title: "Malicious JS URL",
                url: "javascript:alert(1)",
                snippet: "Should be rejected",
            },
            "tavily"
        ),
        normalizeSearchResult(
            {
                title: "Study B",
                url: "https://nature.com/articles/sleep-2024",
                snippet: "Independent study.",
            },
            "tavily"
        ),
    ].filter(Boolean);

    assert.equal(rawItems.length, 3, "javascript: URL must be rejected");
    const deduped = deduplicateSearchResults(rawItems, 10);
    assert.equal(deduped.length, 2, "Duplicate canonical URLs must be merged");
    assert.equal(deduped[0].snippet, "Richer snippet merged from duplicate.");
    assert.ok(deduped[0].publishedDate);

    // Query deduplication within a single task/chat queryCache
    let providerCalls = 0;
    const queryCache = new Map();
    const tavily = new TavilySearchProvider(() => "test-tavily-key");
    const httpClient = async () => {
        providerCalls += 1;
        return {
            status: 200,
            ok: true,
            text: JSON.stringify({
                results: [
                    {
                        title: "Cached Study",
                        url: "https://pubmed.ncbi.nlm.nih.gov/999999/",
                        content: "Verified content.",
                    },
                ],
            }),
        };
    };

    const first = await executeWebSearch("  Daily Walking   Sleep Study ", {
        providers: [tavily],
        httpClient,
        queryCache,
        sleepFn: instantSleep,
    });
    const second = await executeWebSearch("daily walking sleep study", {
        providers: [tavily],
        httpClient,
        queryCache,
        sleepFn: instantSleep,
    });

    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(second.cached, true);
    assert.equal(providerCalls, 1, "Identical normalized query should reuse cache without re-querying provider");
});

// 9. Research task and chat refusing false completion when all searches return 0 results / fail
test("Search-9: Research task and chat refuse false completion ('I have completed your request.') when web search yields 0 results", async () => {
    const app = createApp();
    const { token } = await registerUser(app, "blocked@greatbot.test");
    const agent = await createResearchAgent(app, token);

    // Simulate a failing/empty DuckDuckGo provider (exact reproduction of the reported bug)
    const failingDdg = {
        id: "duckduckgo",
        name: "DuckDuckGo (Best-Effort)",
        tier: "best_effort",
        isConfigured: () => true,
        handleErrors: (e) => e,
        async search(query) {
            return { provider: "duckduckgo", query, results: [] };
        },
    };
    setTestSearchProviders([failingDdg]);

    let llmCalls = 0;
    setTestAIProvider({
        async generate() {
            llmCalls += 1;
            if (llmCalls === 1) {
                return {
                    text: "",
                    toolCalls: [
                        {
                            id: "call_1",
                            name: "web_search",
                            args: { query: "daily walking improves sleep quality recent study 2024" },
                        },
                    ],
                };
            }
            if (llmCalls === 2) {
                return {
                    text: "",
                    toolCalls: [
                        {
                            id: "call_2",
                            name: "web_search",
                            args: { query: "walking sleep quality study 2023 2024" },
                        },
                    ],
                };
            }
            // Even if the LLM attempts to say "I have completed your request.", the orchestrator MUST block it!
            return {
                text: "I have completed your request.",
                toolCalls: [],
            };
        },
    });

    const createRes = await request(app)
        .post("/api/v1/tasks")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            agentId: agent._id,
            title: "Daily Walking & Sleep Quality Research",
            objective: "Research recent 2023-2024 studies on whether daily walking improves sleep quality.",
        });
    assert.equal(createRes.status, 201);

    const detail = await waitForTaskStatus(app, token, createRes.body.task._id, [STATES.BLOCKED, STATES.COMPLETED, STATES.FAILED]);
    const task = detail.task;

    // MUST be blocked — NEVER completed!
    assert.equal(task.status, STATES.BLOCKED, `Expected blocked status, got ${task.status}`);
    assert.ok(task.progress < 100, "Blocked task must not report 100% completion");
    assert.match(task.error, /Research blocked.*0 usable sources/i);
    assert.doesNotMatch(task.finalResult, /I have completed your request/i);
    assert.match(task.finalResult, /Research Blocked/i);
    assert.equal(task.sourceReferences.length, 0);
    assert.equal(task.searchTelemetry.totalQueries, 2);
    assert.equal(task.searchTelemetry.failedQueries, 2);
    assert.deepEqual(task.searchTelemetry.providersTried, ["duckduckgo"]);

    const logTypes = (task.executionLogs || []).map((l) => l.type);
    assert.ok(logTypes.includes("search_started"));
    assert.ok(logTypes.includes("provider_selected"));
    assert.ok(logTypes.includes("search_failed"));
    assert.ok(logTypes.includes("blocked"));

    // Also test Chat mode refusing false completion when search fails across all queries
    let chatTurnCalls = 0;
    setTestAIProvider({
        async generate() {
            chatTurnCalls += 1;
            if (chatTurnCalls <= 5) {
                return {
                    text: "",
                    toolCalls: [
                        {
                            id: `chat_call_${chatTurnCalls}`,
                            name: "web_search",
                            args: { query: `walking sleep study attempt ${chatTurnCalls}` },
                        },
                    ],
                };
            }
            return { text: "I have completed your request.", toolCalls: [] };
        },
    });

    const msgRes = await request(app)
        .post(`/api/v1/conversations/agent/${agent._id}/messages`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ content: "Find recent 2024 studies on daily walking and sleep quality" });
    assert.equal(msgRes.status, 201);
    assert.doesNotMatch(msgRes.body.assistantMessage.content, /I have completed your request/i);
    assert.match(msgRes.body.assistantMessage.content, /Research Blocked/i);
    assert.ok(chatTurnCalls <= 3, `Circuit breaker should stop chat search loop at <=3 consecutive failures (ran ${chatTurnCalls})`);

    // Verify a blocked task can be retried once a working provider becomes available
    setTestSearchProviders([
        {
            id: "tavily",
            name: "Tavily",
            tier: "primary",
            isConfigured: () => true,
            handleErrors: (e) => e,
            async search(query) {
                return {
                    provider: "tavily",
                    providerName: "Tavily",
                    query,
                    results: [
                        {
                            title: "Walking and Sleep Study 2024",
                            url: "https://pubmed.ncbi.nlm.nih.gov/38000001/",
                            snippet: "Daily walking improved sleep duration and efficiency.",
                            source: "pubmed.ncbi.nlm.nih.gov",
                            publishedDate: "2024-03-01T00:00:00.000Z",
                            retrievedAt: new Date().toISOString(),
                            provider: "tavily",
                        },
                    ],
                };
            },
        },
    ]);
    let retryStep = 0;
    setTestAIProvider({
        async generate() {
            retryStep += 1;
            if (retryStep === 1) {
                return {
                    text: "",
                    toolCalls: [{ id: "retry_1", name: "web_search", args: { query: "daily walking sleep 2024" } }],
                };
            }
            return { text: "Verified study from PubMed confirms daily walking improves sleep efficiency.", toolCalls: [] };
        },
    });
    const retryRes = await request(app)
        .post(`/api/v1/tasks/${task._id}/retry`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF);
    assert.equal(retryRes.status, 200);
    const recovered = await waitForTaskStatus(app, token, task._id, [STATES.COMPLETED, STATES.FAILED]);
    assert.equal(recovered.task.status, STATES.COMPLETED);
    assert.equal(recovered.task.sourceReferences.length, 1);
});

// 10. Genuine citations in generated reports + fallback + page extraction + partial limitation disclosure
test("Search-10: Successful research via fallback provider extracts pages, strips fabricated citations, cites genuine URLs, and discloses partial limitations", async () => {
    const app = createApp();
    const { token } = await registerUser(app, "citations@greatbot.test");
    const agent = await createResearchAgent(app, token);

    // Primary Tavily fails with 429; Fallback Brave succeeds with 2 verified sources
    const failingTavily = {
        id: "tavily",
        name: "Tavily",
        tier: "primary",
        isConfigured: () => true,
        handleErrors: (e) => e,
        async search() {
            const err = new Error("Tavily rate limited (HTTP 429)");
            err.code = SEARCH_ERROR_CODES.HTTP_429;
            err.status = 429;
            err.retryable = false;
            throw err;
        },
    };
    const workingBrave = {
        id: "brave",
        name: "Brave Search",
        tier: "primary",
        isConfigured: () => true,
        handleErrors: (e) => e,
        async search(query) {
            return {
                provider: "brave",
                providerName: "Brave Search",
                query,
                results: [
                    {
                        title: "NIH Cohort Study: Walking and Sleep Efficiency (2024)",
                        url: "https://pubmed.ncbi.nlm.nih.gov/38900111/",
                        snippet: "Daily 30-minute brisk walking improved sleep efficiency by 14% across 1,200 adults.",
                        source: "pubmed.ncbi.nlm.nih.gov",
                        publishedDate: "2024-04-12T00:00:00.000Z",
                        retrievedAt: new Date().toISOString(),
                        provider: "brave",
                    },
                    {
                        title: "Sleep Medicine Reviews: Physical Activity Systematic Review",
                        url: "https://www.sciencedirect.com/science/article/pii/S1087079224000456",
                        snippet: "Systematic review confirming moderate walking reduces insomnia severity.",
                        source: "sciencedirect.com",
                        publishedDate: "2024-02-20T00:00:00.000Z",
                        retrievedAt: new Date().toISOString(),
                        provider: "brave",
                    },
                ],
            };
        },
    };
    setTestSearchProviders([failingTavily, workingBrave]);

    // First page extracts cleanly; second page returns 403 (triggers partial limitation snippet fallback)
    setTestPageFetcher(async (url) => {
        if (url.includes("pubmed.ncbi.nlm.nih.gov")) {
            return {
                url,
                status: 200,
                ok: true,
                text: "<html><head><title>NIH Cohort Study: Walking and Sleep Efficiency (2024)</title></head><body><p>A 2024 prospective study found that 30 minutes of daily walking significantly improved sleep efficiency and reduced wake-after-sleep-onset.</p></body></html>",
            };
        }
        return { url, status: 403, ok: false, text: "Paywall Forbidden" };
    });

    let step = 0;
    setTestAIProvider({
        async generate() {
            step += 1;
            if (step === 1) {
                return {
                    text: "",
                    toolCalls: [
                        {
                            id: "res_1",
                            name: "web_research",
                            args: { query: "daily walking improves sleep quality 2024 study", maxSources: 2 },
                        },
                    ],
                };
            }
            if (step === 2) {
                // Intentionally include one genuine retrieved URL AND one fabricated/hallucinated URL
                // to prove generate_report strips fabricated citations and attaches verified retrieved URLs.
                return {
                    text: "",
                    toolCalls: [
                        {
                            id: "rep_1",
                            name: "generate_report",
                            args: {
                                title: "Daily Walking & Sleep Quality Evidence Report",
                                format: "md",
                                executiveSummary: "Recent 2024 evidence shows regular daily walking improves sleep efficiency and lowers insomnia severity.",
                                findings: [
                                    "Daily 30-minute brisk walking improved sleep efficiency by 14% in a 2024 NIH cohort.",
                                    "Systematic review evidence supports moderate walking for reducing insomnia severity.",
                                ],
                                references: [
                                    { title: "NIH Cohort Study", url: "https://pubmed.ncbi.nlm.nih.gov/38900111/" },
                                    { title: "Fabricated Hallucinated Study", url: "https://fake-hallucinated-study.invalid/2024" },
                                ],
                                conclusions: "Consistent daytime walking is a well-supported non-pharmacological sleep intervention.",
                            },
                        },
                    ],
                };
            }
            return {
                text: "# Daily Walking & Sleep Quality\n\nEvidence from verified 2024 studies shows daily walking improves sleep efficiency. A full report has been generated.",
                toolCalls: [],
            };
        },
    });

    const createRes = await request(app)
        .post("/api/v1/tasks")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            agentId: agent._id,
            title: "Walking & Sleep Quality Report",
            objective: "Research 2024 studies on daily walking and sleep quality and generate a cited report.",
        });
    assert.equal(createRes.status, 201);

    const detail = await waitForTaskStatus(app, token, createRes.body.task._id, [STATES.COMPLETED, STATES.BLOCKED, STATES.FAILED]);
    const task = detail.task;

    assert.equal(task.status, STATES.COMPLETED);
    assert.equal(task.sourceReferences.length, 2);
    assert.equal(task.searchTelemetry.fallbackUsed, true);
    assert.deepEqual(task.searchTelemetry.selectedProviders, ["Brave Search"]);
    assert.match(task.searchTelemetry.limitationNote, /fallback provider Brave Search/i);
    assert.match(task.searchTelemetry.limitationNote, /Full page extraction failed/i);
    assert.match(task.finalResult, /Research Notes & Limitations/i);

    // Verify real-time structured execution log events
    const logTypes = (task.executionLogs || []).map((l) => l.type);
    for (const requiredEvent of [
        "search_started",
        "provider_selected",
        "search_failed",
        "fallback_selected",
        "search_completed",
        "results_retrieved",
        "page_extraction_started",
        "page_extraction_completed",
        "research_analysis_started",
        "report_generated",
    ]) {
        assert.ok(logTypes.includes(requiredEvent), `Missing execution log event: ${requiredEvent}`);
    }

    // Verify generated report contains ONLY genuine retrieved citations (fabricated URL stripped!)
    const reportsRes = await request(app)
        .get("/api/v1/reports")
        .set("Authorization", `Bearer ${token}`);
    assert.equal(reportsRes.status, 200);
    assert.equal(reportsRes.body.reports.length, 1);

    const report = reportsRes.body.reports[0];
    const citedUrls = (report.references || []).map((r) => r.url);
    assert.ok(citedUrls.includes("https://pubmed.ncbi.nlm.nih.gov/38900111/"), "Report must cite retrieved NIH study URL");
    assert.ok(
        citedUrls.includes("https://www.sciencedirect.com/science/article/pii/S1087079224000456"),
        "Report must include second retrieved source URL"
    );
    assert.ok(
        !citedUrls.includes("https://fake-hallucinated-study.invalid/2024"),
        "Fabricated/unverified citation URL must be rejected from generated reports"
    );
    assert.doesNotMatch(report.markdownPreview, /fake-hallucinated-study\.invalid/i);
    assert.match(report.markdownPreview, /pubmed\.ncbi\.nlm\.nih\.gov\/38900111/);
});
