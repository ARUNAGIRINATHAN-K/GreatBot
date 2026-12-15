import { env } from "../../config/env.js";
import { safeFetch } from "../ssrfGuard.js";
import {
    SEARCH_ERROR_CODES,
    SearchProviderError,
    cleanText,
    deduplicateSearchResults,
    normalizeSearchResult,
    validateResultUrl,
} from "./types.js";

function classifyHttpFailure(providerId, status, bodyText = "") {
    const snippet = cleanText(bodyText, 180);
    if (status === 401) {
        return new SearchProviderError({
            provider: providerId,
            code: SEARCH_ERROR_CODES.HTTP_401,
            status,
            retryable: false,
            message: `${providerId} rejected credentials (HTTP 401). Check server API key configuration.`,
            details: snippet,
        });
    }
    if (status === 403) {
        return new SearchProviderError({
            provider: providerId,
            code: SEARCH_ERROR_CODES.HTTP_403,
            status,
            retryable: false,
            message: `${providerId} returned HTTP 403 Forbidden (blocked or invalid access).`,
            details: snippet,
        });
    }
    if (status === 429) {
        return new SearchProviderError({
            provider: providerId,
            code: SEARCH_ERROR_CODES.HTTP_429,
            status,
            retryable: true,
            message: `${providerId} rate limited the request (HTTP 429).`,
            details: snippet,
        });
    }
    if (status >= 500 && status <= 599) {
        return new SearchProviderError({
            provider: providerId,
            code: SEARCH_ERROR_CODES.HTTP_5XX,
            status,
            retryable: true,
            message: `${providerId} encountered a server error (HTTP ${status}).`,
            details: snippet,
        });
    }
    return new SearchProviderError({
        provider: providerId,
        code: SEARCH_ERROR_CODES.HTTP_ERROR,
        status,
        retryable: false,
        message: `${providerId} returned unexpected HTTP ${status}.`,
        details: snippet,
    });
}

function parseJsonResponse(providerId, text) {
    if (typeof text !== "string" || !text.trim()) {
        throw new SearchProviderError({
            provider: providerId,
            code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
            retryable: false,
            message: `${providerId} returned an empty response body.`,
        });
    }
    try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object") {
            throw new Error("Response root is not a JSON object.");
        }
        return parsed;
    } catch (err) {
        throw new SearchProviderError({
            provider: providerId,
            code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
            retryable: false,
            message: `${providerId} returned invalid JSON payload.`,
            details: err.message,
            cause: err,
        });
    }
}

export class BaseSearchProvider {
    constructor({ id, name, tier = "primary" }) {
        this.id = id;
        this.name = name;
        this.tier = tier;
    }

    isConfigured() {
        return false;
    }

    async fetchRaw() {
        throw new Error(`${this.id}: fetchRaw not implemented`);
    }

    normalizeResults() {
        throw new Error(`${this.id}: normalizeResults not implemented`);
    }

    handleErrors(err) {
        if (err instanceof SearchProviderError) return err;

        const name = String(err?.name || "");
        const msg = String(err?.message || "Unknown search provider error");
        const lower = msg.toLowerCase();

        if (
            name === "TimeoutError" ||
            name === "AbortError" ||
            lower.includes("timed out") ||
            lower.includes("timeout") ||
            lower.includes("aborted")
        ) {
            return new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.TIMEOUT,
                retryable: true,
                message: `${this.name} request timed out.`,
                details: msg,
                cause: err,
            });
        }

        return new SearchProviderError({
            provider: this.id,
            code: SEARCH_ERROR_CODES.NETWORK_ERROR,
            retryable: true,
            message: `${this.name} request failed: ${msg}`,
            details: msg,
            cause: err,
        });
    }

    async search(query, options = {}) {
        const maxResults = Math.max(1, Math.min(20, Number(options.maxResults || 5)));
        const timeoutMs = Number(options.timeoutMs || env.searchTimeoutMs || 12_000);
        const httpClient = options.httpClient || safeFetch;
        const retrievedAt = new Date().toISOString();

        try {
            const rawResponse = await this.fetchRaw(query, {
                ...options,
                maxResults,
                timeoutMs,
                httpClient,
            });
            const normalized = this.normalizeResults(rawResponse, query, retrievedAt);
            const deduped = deduplicateSearchResults(normalized, maxResults);

            if (deduped.length === 0) {
                throw new SearchProviderError({
                    provider: this.id,
                    code: SEARCH_ERROR_CODES.EMPTY_RESULTS,
                    retryable: false,
                    message: `${this.name} returned 0 usable web results for "${query}".`,
                });
            }

            return {
                provider: this.id,
                providerName: this.name,
                query,
                results: deduped,
                retrievedAt,
            };
        } catch (err) {
            throw this.handleErrors(err);
        }
    }
}

export class TavilySearchProvider extends BaseSearchProvider {
    constructor(apiKeyGetter = () => env.tavilyApiKey) {
        super({ id: "tavily", name: "Tavily", tier: "primary" });
        this.getApiKey = apiKeyGetter;
    }

    isConfigured() {
        return Boolean(this.getApiKey());
    }

    async fetchRaw(query, { maxResults, timeoutMs, httpClient, signal }) {
        const apiKey = this.getApiKey();
        if (!apiKey) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.NOT_CONFIGURED,
                message: "Tavily API key is not configured.",
            });
        }

        const res = await httpClient("https://api.tavily.com/search", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                api_key: apiKey,
                query,
                max_results: maxResults,
                search_depth: "basic",
                include_answer: false,
            }),
            timeoutMs,
            signal,
        });

        if (res.status < 200 || res.status >= 300) {
            throw classifyHttpFailure(this.id, res.status, res.text);
        }

        return parseJsonResponse(this.id, res.text);
    }

    normalizeResults(response, _query, retrievedAt) {
        if (!response || !Array.isArray(response.results)) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
                message: "Tavily response did not contain a valid results array.",
            });
        }
        return response.results
            .map((item) =>
                normalizeSearchResult(
                    {
                        title: item.title,
                        url: item.url,
                        snippet: item.content || item.snippet,
                        publishedDate: item.published_date || item.publishedDate || null,
                    },
                    this.id,
                    retrievedAt
                )
            )
            .filter(Boolean);
    }
}

export class BraveSearchProvider extends BaseSearchProvider {
    constructor(apiKeyGetter = () => env.braveSearchApiKey) {
        super({ id: "brave", name: "Brave Search", tier: "primary" });
        this.getApiKey = apiKeyGetter;
    }

    isConfigured() {
        return Boolean(this.getApiKey());
    }

    async fetchRaw(query, { maxResults, timeoutMs, httpClient, signal }) {
        const apiKey = this.getApiKey();
        if (!apiKey) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.NOT_CONFIGURED,
                message: "Brave Search API key is not configured.",
            });
        }

        const endpoint = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
        const res = await httpClient(endpoint, {
            method: "GET",
            headers: {
                "X-Subscription-Token": apiKey,
                Accept: "application/json",
            },
            timeoutMs,
            signal,
        });

        if (res.status < 200 || res.status >= 300) {
            throw classifyHttpFailure(this.id, res.status, res.text);
        }

        return parseJsonResponse(this.id, res.text);
    }

    normalizeResults(response, _query, retrievedAt) {
        if (!response || typeof response !== "object" || (response.web && !Array.isArray(response.web.results))) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
                message: "Brave Search response did not contain a valid web.results array.",
            });
        }
        if (!response.web) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
                message: "Brave Search response was missing expected web search payload.",
            });
        }
        return response.web.results
            .map((item) =>
                normalizeSearchResult(
                    {
                        title: item.title,
                        url: item.url,
                        snippet: item.description || (Array.isArray(item.extra_snippets) ? item.extra_snippets[0] : ""),
                        source: item.meta_url?.hostname || "",
                        publishedDate: item.page_age || item.age || null,
                    },
                    this.id,
                    retrievedAt
                )
            )
            .filter(Boolean);
    }
}

export class ExaSearchProvider extends BaseSearchProvider {
    constructor(apiKeyGetter = () => env.exaApiKey) {
        super({ id: "exa", name: "Exa", tier: "primary" });
        this.getApiKey = apiKeyGetter;
    }

    isConfigured() {
        return Boolean(this.getApiKey());
    }

    async fetchRaw(query, { maxResults, timeoutMs, httpClient, signal }) {
        const apiKey = this.getApiKey();
        if (!apiKey) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.NOT_CONFIGURED,
                message: "Exa API key is not configured.",
            });
        }

        const res = await httpClient("https://api.exa.ai/search", {
            method: "POST",
            headers: {
                "x-api-key": apiKey,
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify({
                query,
                numResults: maxResults,
                type: "auto",
                contents: {
                    text: { maxCharacters: 600 },
                    highlights: { numSentences: 2 },
                },
            }),
            timeoutMs,
            signal,
        });

        if (res.status < 200 || res.status >= 300) {
            throw classifyHttpFailure(this.id, res.status, res.text);
        }

        return parseJsonResponse(this.id, res.text);
    }

    normalizeResults(response, _query, retrievedAt) {
        if (!response || !Array.isArray(response.results)) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
                message: "Exa response did not contain a valid results array.",
            });
        }
        return response.results
            .map((item) => {
                const snippet =
                    (Array.isArray(item.highlights) && item.highlights.filter(Boolean).join(" ")) ||
                    item.text ||
                    item.summary ||
                    "";
                return normalizeSearchResult(
                    {
                        title: item.title,
                        url: item.url,
                        snippet,
                        publishedDate: item.publishedDate || item.published_date || null,
                    },
                    this.id,
                    retrievedAt
                );
            })
            .filter(Boolean);
    }
}

export class SerperSearchProvider extends BaseSearchProvider {
    constructor(apiKeyGetter = () => env.serperApiKey) {
        super({ id: "serper", name: "Serper", tier: "primary" });
        this.getApiKey = apiKeyGetter;
    }

    isConfigured() {
        return Boolean(this.getApiKey());
    }

    async fetchRaw(query, { maxResults, timeoutMs, httpClient, signal }) {
        const apiKey = this.getApiKey();
        if (!apiKey) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.NOT_CONFIGURED,
                message: "Serper API key is not configured.",
            });
        }

        const res = await httpClient("https://google.serper.dev/search", {
            method: "POST",
            headers: {
                "X-API-KEY": apiKey,
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify({ q: query, num: maxResults }),
            timeoutMs,
            signal,
        });

        if (res.status < 200 || res.status >= 300) {
            throw classifyHttpFailure(this.id, res.status, res.text);
        }

        return parseJsonResponse(this.id, res.text);
    }

    normalizeResults(response, _query, retrievedAt) {
        if (!response || !Array.isArray(response.organic)) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
                message: "Serper response did not contain an organic results array.",
            });
        }
        return response.organic
            .map((item) =>
                normalizeSearchResult(
                    {
                        title: item.title,
                        url: item.link || item.url,
                        snippet: item.snippet,
                        publishedDate: item.date || null,
                    },
                    this.id,
                    retrievedAt
                )
            )
            .filter(Boolean);
    }
}

export class SearXNGSearchProvider extends BaseSearchProvider {
    constructor(baseUrlGetter = () => env.searxngBaseUrl) {
        super({ id: "searxng", name: "SearXNG", tier: "self_hosted" });
        this.getBaseUrl = baseUrlGetter;
    }

    isConfigured() {
        const raw = this.getBaseUrl();
        if (!raw) return false;
        try {
            const parsed = new URL(raw);
            return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
            return false;
        }
    }

    async fetchRaw(query, { maxResults, timeoutMs, httpClient, signal }) {
        const baseUrl = this.getBaseUrl();
        if (!this.isConfigured()) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.NOT_CONFIGURED,
                message: "SearXNG base URL is not configured or invalid.",
            });
        }

        const endpoint = `${baseUrl.replace(/\/+$/, "")}/search?q=${encodeURIComponent(query)}&format=json&language=en&safesearch=1`;
        const res = await httpClient(endpoint, {
            method: "GET",
            headers: { Accept: "application/json" },
            timeoutMs,
            signal,
        });

        if (res.status < 200 || res.status >= 300) {
            throw classifyHttpFailure(this.id, res.status, res.text);
        }

        const data = parseJsonResponse(this.id, res.text);
        return { ...data, _maxResults: maxResults };
    }

    normalizeResults(response, _query, retrievedAt) {
        if (!response || !Array.isArray(response.results)) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
                message: "SearXNG response did not contain a valid results array.",
            });
        }
        return response.results
            .map((item) =>
                normalizeSearchResult(
                    {
                        title: item.title,
                        url: item.url,
                        snippet: item.content || item.snippet || "",
                        source: Array.isArray(item.engines) && item.engines.length ? item.engines[0] : "",
                        publishedDate: item.publishedDate || item.pubdate || null,
                    },
                    this.id,
                    retrievedAt
                )
            )
            .filter(Boolean);
    }
}

function unwrapDuckDuckGoHref(rawHref) {
    if (!rawHref) return "";
    const decoded = String(rawHref).replace(/&amp;/g, "&").trim();
    try {
        const full = decoded.startsWith("//") ? `https:${decoded}` : decoded;
        const parsed = new URL(full, "https://duckduckgo.com");
        const uddg = parsed.searchParams.get("uddg");
        if (uddg) {
            return validateResultUrl(decodeURIComponent(uddg));
        }
        return validateResultUrl(parsed.href);
    } catch {
        return "";
    }
}

export class DuckDuckGoSearchProvider extends BaseSearchProvider {
    constructor(enabledGetter = () => env.duckduckgoEnabled) {
        super({ id: "duckduckgo", name: "DuckDuckGo (Best-Effort)", tier: "best_effort" });
        this.isEnabled = enabledGetter;
    }

    isConfigured() {
        return Boolean(this.isEnabled());
    }

    async fetchRaw(query, { timeoutMs, httpClient, signal }) {
        // Use DuckDuckGo's HTML search endpoint (NOT the Instant Answer API, which only returns Wikipedia-style summaries).
        const endpoint = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
        const res = await httpClient(endpoint, {
            method: "GET",
            headers: {
                Accept: "text/html,application/xhtml+xml",
                "Accept-Language": "en-US,en;q=0.9",
            },
            timeoutMs,
            signal,
        });

        // DuckDuckGo returns 202 or 403/429 with an anomaly/CAPTCHA challenge when bot-blocking datacenter IPs
        if (res.status === 202) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.BLOCKED_RESPONSE,
                status: 202,
                retryable: false,
                message: "DuckDuckGo returned HTTP 202 bot-verification challenge.",
            });
        }
        if (res.status < 200 || res.status >= 300) {
            throw classifyHttpFailure(this.id, res.status, res.text);
        }

        const html = String(res.text || "");
        if (/anomaly-modal|bots use duckduckgo|captcha|please complete the following challenge/i.test(html)) {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.BLOCKED_RESPONSE,
                status: res.status,
                retryable: false,
                message: "DuckDuckGo blocked the request with an anti-bot challenge.",
            });
        }

        return { html };
    }

    normalizeResults(response, _query, retrievedAt) {
        if (!response || typeof response.html !== "string") {
            throw new SearchProviderError({
                provider: this.id,
                code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
                message: "DuckDuckGo returned an unexpected response payload.",
            });
        }

        const html = response.html;
        const results = [];

        // Match each DuckDuckGo HTML result block or link + snippet pair
        const linkRegex = /<a[^>]*class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        const snippetRegex = /<(?:a|div|span)[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi;

        const links = [];
        let m;
        while ((m = linkRegex.exec(html)) !== null) {
            const url = unwrapDuckDuckGoHref(m[1]);
            const title = cleanText(m[2], 240);
            if (url && title) {
                links.push({ url, title, index: m.index });
            }
        }

        const snippets = [];
        while ((m = snippetRegex.exec(html)) !== null) {
            snippets.push({ text: cleanText(m[1], 600), index: m.index });
        }

        for (let i = 0; i < links.length; i++) {
            const current = links[i];
            const nextIndex = links[i + 1]?.index ?? Number.POSITIVE_INFINITY;
            const matchedSnippet = snippets.find((s) => s.index > current.index && s.index < nextIndex);
            const normalized = normalizeSearchResult(
                {
                    title: current.title,
                    url: current.url,
                    snippet: matchedSnippet?.text || "",
                },
                this.id,
                retrievedAt
            );
            if (normalized) results.push(normalized);
        }

        return results;
    }
}

export function createDefaultSearchProviders() {
    return {
        tavily: new TavilySearchProvider(),
        brave: new BraveSearchProvider(),
        exa: new ExaSearchProvider(),
        serper: new SerperSearchProvider(),
        searxng: new SearXNGSearchProvider(),
        duckduckgo: new DuckDuckGoSearchProvider(),
    };
}
