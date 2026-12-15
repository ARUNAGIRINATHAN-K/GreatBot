import { env } from "../../config/env.js";
import { createDefaultSearchProviders } from "./providers.js";
import {
    SEARCH_ERROR_CODES,
    SearchProviderError,
    normalizeQueryKey,
} from "./types.js";

const DEFAULT_ORDER = ["tavily", "brave", "exa", "serper", "searxng", "duckduckgo"];

let testProvidersOverride = null;

export function setTestSearchProviders(providers) {
    testProvidersOverride = Array.isArray(providers) ? providers : null;
}

function defaultSleep(ms) {
    return new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        t.unref?.();
    });
}

export function resolveProviderOrder({
    primaryProvider = env.searchProvider,
    fallbackProviders = env.searchFallbackProviders,
    providerMap = createDefaultSearchProviders(),
} = {}) {
    const order = [];
    const seen = new Set();

    const addIfValid = (id) => {
        const key = String(id || "").trim().toLowerCase();
        if (!key || key === "auto" || seen.has(key) || !providerMap[key]) return;
        seen.add(key);
        order.push(providerMap[key]);
    };

    addIfValid(primaryProvider);
    for (const id of Array.isArray(fallbackProviders) ? fallbackProviders : []) {
        addIfValid(id);
    }
    for (const id of DEFAULT_ORDER) {
        addIfValid(id);
    }

    return order.filter((p) => p.isConfigured());
}

export function getSearchProviderStatus() {
    const providerMap = createDefaultSearchProviders();
    const activeChain = testProvidersOverride
        ? testProvidersOverride.filter((p) => (typeof p.isConfigured === "function" ? p.isConfigured() : true))
        : resolveProviderOrder({ providerMap });

    const all = Object.values(providerMap).map((p) => ({
        id: p.id,
        name: p.name,
        tier: p.tier,
        configured: p.isConfigured(),
    }));

    return {
        primarySetting: env.searchProvider,
        activeOrder: activeChain.map((p) => p.id),
        hasProductionProvider: activeChain.some((p) => p.tier !== "best_effort"),
        providers: all,
    };
}

export async function executeWebSearch(query, options = {}) {
    const cleanQuery = String(query || "").trim();
    const maxResults = Math.max(1, Math.min(20, Number(options.maxResults || 5)));
    const timeoutMs = Number(options.timeoutMs || env.searchTimeoutMs || 12_000);
    const maxRetries = Math.max(1, Math.min(4, Number(options.maxRetries || env.searchMaxRetries || 2)));
    const baseBackoffMs = Number(options.baseBackoffMs ?? 400);
    const sleepFn = options.sleepFn || defaultSleep;
    const onEvent = typeof options.onEvent === "function" ? options.onEvent : null;
    const queryCache = options.queryCache instanceof Map ? options.queryCache : null;
    const queryKey = normalizeQueryKey(cleanQuery);
    const startedAt = Date.now();

    const emit = async (event) => {
        if (!onEvent) return;
        try {
            await onEvent({ timestamp: new Date().toISOString(), ...event });
        } catch {
            // Telemetry observer errors must never break search execution
        }
    };

    if (!cleanQuery) {
        const err = new SearchProviderError({
            provider: "search",
            code: SEARCH_ERROR_CODES.INVALID_RESPONSE,
            message: "Search query cannot be empty.",
        });
        return {
            ok: false,
            query: cleanQuery,
            provider: null,
            providerName: null,
            fallbackUsed: false,
            providersTried: [],
            attempts: [],
            results: [],
            durationMs: 0,
            error: err,
            cached: false,
        };
    }

    // Prevent repetitive identical searches inside the same task/chat run
    if (queryCache && queryCache.has(queryKey)) {
        const cached = queryCache.get(queryKey);
        if (cached.ok) {
            await emit({
                type: "results_retrieved",
                query: cleanQuery,
                provider: cached.provider,
                providerName: cached.providerName,
                resultCount: cached.results.length,
                cached: true,
                message: `Reused ${cached.results.length} cached results from ${cached.providerName || cached.provider} for "${cleanQuery}"`,
            });
        } else {
            await emit({
                type: "search_failed",
                query: cleanQuery,
                provider: cached.providersTried?.join(", ") || "none",
                error: cached.error?.message || "Previous identical search failed across all configured providers.",
                cached: true,
                message: `Skipped duplicate failing search "${cleanQuery}" (already failed across ${cached.providersTried?.join(", ") || "configured providers"}).`,
            });
        }
        return { ...cached, cached: true };
    }

    const providers = Array.isArray(options.providers)
        ? options.providers.filter((p) => (typeof p.isConfigured === "function" ? p.isConfigured() : true))
        : testProvidersOverride
        ? testProvidersOverride.filter((p) => (typeof p.isConfigured === "function" ? p.isConfigured() : true))
        : resolveProviderOrder();

    await emit({
        type: "search_started",
        query: cleanQuery,
        configuredProviders: providers.map((p) => p.id),
        message: `Search started for "${cleanQuery}"`,
    });

    if (providers.length === 0) {
        const error = new SearchProviderError({
            provider: "none",
            code: SEARCH_ERROR_CODES.NOT_CONFIGURED,
            message:
                "No web search provider is configured. Set TAVILY_API_KEY, BRAVE_SEARCH_API_KEY, EXA_API_KEY, SERPER_API_KEY, or SEARXNG_BASE_URL on the server.",
        });
        await emit({
            type: "search_failed",
            query: cleanQuery,
            provider: "none",
            code: error.code,
            error: error.message,
            message: error.message,
        });
        const result = {
            ok: false,
            query: cleanQuery,
            provider: null,
            providerName: null,
            fallbackUsed: false,
            providersTried: [],
            attempts: [],
            results: [],
            durationMs: Math.max(1, Date.now() - startedAt),
            error,
            cached: false,
        };
        if (queryCache) queryCache.set(queryKey, result);
        return result;
    }

    const providersTried = [];
    const attempts = [];
    let lastProviderError = null;
    let previousProviderId = null;

    for (let idx = 0; idx < providers.length; idx++) {
        const provider = providers[idx];
        providersTried.push(provider.id);

        if (idx === 0) {
            await emit({
                type: "provider_selected",
                provider: provider.id,
                providerName: provider.name || provider.id,
                query: cleanQuery,
                message: `Provider selected: ${provider.name || provider.id}`,
            });
        } else {
            await emit({
                type: "fallback_selected",
                provider: provider.id,
                providerName: provider.name || provider.id,
                previousProvider: previousProviderId,
                reason: lastProviderError?.message || "Primary provider failed",
                query: cleanQuery,
                message: `Fallback provider selected: ${provider.name || provider.id} (after ${previousProviderId}: ${lastProviderError?.code || "error"})`,
            });
        }

        previousProviderId = provider.id;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            const attemptStart = Date.now();
            try {
                const searchOutput = await provider.search(cleanQuery, {
                    maxResults,
                    timeoutMs,
                    httpClient: options.httpClient,
                    signal: options.signal,
                });

                const attemptDuration = Math.max(1, Date.now() - attemptStart);
                const results = Array.isArray(searchOutput?.results) ? searchOutput.results : [];

                if (results.length === 0) {
                    throw new SearchProviderError({
                        provider: provider.id,
                        code: SEARCH_ERROR_CODES.EMPTY_RESULTS,
                        retryable: false,
                        message: `${provider.name || provider.id} returned 0 usable results for "${cleanQuery}".`,
                    });
                }

                attempts.push({
                    provider: provider.id,
                    providerName: provider.name || provider.id,
                    attempt,
                    status: "succeeded",
                    resultCount: results.length,
                    durationMs: attemptDuration,
                });

                const totalDuration = Math.max(1, Date.now() - startedAt);
                const fallbackUsed = idx > 0;
                const partialLimitations = fallbackUsed
                    ? `Primary provider (${providers[0].name || providers[0].id}) failed; results retrieved via fallback provider ${provider.name || provider.id}.`
                    : null;

                await emit({
                    type: "search_completed",
                    provider: provider.id,
                    providerName: provider.name || provider.id,
                    query: cleanQuery,
                    resultCount: results.length,
                    durationMs: attemptDuration,
                    fallbackUsed,
                    message: `Search completed via ${provider.name || provider.id} (${results.length} results in ${attemptDuration}ms)`,
                });

                await emit({
                    type: "results_retrieved",
                    provider: provider.id,
                    providerName: provider.name || provider.id,
                    query: cleanQuery,
                    resultCount: results.length,
                    sources: results.map((r) => r.source).filter(Boolean),
                    message: `Results retrieved: ${results.length} verified source${results.length === 1 ? "" : "s"} from ${provider.name || provider.id}`,
                });

                const finalPayload = {
                    ok: true,
                    query: cleanQuery,
                    provider: provider.id,
                    providerName: provider.name || provider.id,
                    fallbackUsed,
                    providersTried,
                    attempts,
                    results,
                    durationMs: totalDuration,
                    partialLimitations,
                    error: null,
                    cached: false,
                };

                if (queryCache) queryCache.set(queryKey, finalPayload);
                return finalPayload;
            } catch (rawErr) {
                const attemptDuration = Math.max(1, Date.now() - attemptStart);
                const normErr =
                    typeof provider.handleErrors === "function"
                        ? provider.handleErrors(rawErr)
                        : rawErr instanceof SearchProviderError
                        ? rawErr
                        : new SearchProviderError({
                              provider: provider.id,
                              code: SEARCH_ERROR_CODES.NETWORK_ERROR,
                              message: rawErr?.message || "Unknown search error",
                              cause: rawErr,
                          });

                lastProviderError = normErr;
                attempts.push({
                    provider: provider.id,
                    providerName: provider.name || provider.id,
                    attempt,
                    status: "failed",
                    code: normErr.code,
                    httpStatus: normErr.status ?? null,
                    error: normErr.message,
                    durationMs: attemptDuration,
                });

                const shouldRetry = normErr.retryable && attempt < maxRetries && !options.signal?.aborted;
                if (shouldRetry) {
                    const jitter = Math.floor(Math.random() * Math.max(25, Math.round(baseBackoffMs * 0.4)));
                    const delayMs = baseBackoffMs * Math.pow(2, attempt - 1) + jitter;
                    await sleepFn(delayMs);
                    continue;
                }

                await emit({
                    type: "search_failed",
                    provider: provider.id,
                    providerName: provider.name || provider.id,
                    query: cleanQuery,
                    code: normErr.code,
                    status: normErr.status ?? null,
                    error: normErr.message,
                    durationMs: attemptDuration,
                    message: `Search failed on ${provider.name || provider.id}: ${normErr.message}`,
                });
                break;
            }
        }
    }

    const failureSummary = attempts
        .filter((a) => a.status === "failed")
        .map((a) => `${a.providerName} (${a.code}${a.httpStatus ? ` ${a.httpStatus}` : ""}: ${a.error})`)
        .join("; ");

    const onlyBestEffort = providers.every((p) => p.tier === "best_effort");
    const remediation = onlyBestEffort
        ? " Configure TAVILY_API_KEY, BRAVE_SEARCH_API_KEY, EXA_API_KEY, SERPER_API_KEY, or SEARXNG_BASE_URL on the server for reliable web research."
        : " Verify provider API keys, rate limits, or network connectivity and retry the task.";

    const aggregatedError = new SearchProviderError({
        provider: providersTried.join(","),
        code: lastProviderError?.code || SEARCH_ERROR_CODES.EMPTY_RESULTS,
        status: lastProviderError?.status ?? null,
        retryable: false,
        message: `All search providers failed for "${cleanQuery}": ${failureSummary}.${remediation}`,
        details: { providersTried, attempts },
    });

    const failedPayload = {
        ok: false,
        query: cleanQuery,
        provider: null,
        providerName: null,
        fallbackUsed: providersTried.length > 1,
        providersTried,
        attempts,
        results: [],
        durationMs: Math.max(1, Date.now() - startedAt),
        partialLimitations: null,
        error: aggregatedError,
        cached: false,
    };

    if (queryCache) queryCache.set(queryKey, failedPayload);
    return failedPayload;
}
