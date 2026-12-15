export const SEARCH_ERROR_CODES = {
    NOT_CONFIGURED: "NOT_CONFIGURED",
    TIMEOUT: "TIMEOUT",
    HTTP_401: "HTTP_401",
    HTTP_403: "HTTP_403",
    HTTP_429: "HTTP_429",
    HTTP_5XX: "HTTP_5XX",
    HTTP_ERROR: "HTTP_ERROR",
    BLOCKED_RESPONSE: "BLOCKED_RESPONSE",
    INVALID_RESPONSE: "INVALID_RESPONSE",
    EMPTY_RESULTS: "EMPTY_RESULTS",
    NETWORK_ERROR: "NETWORK_ERROR",
};

export class SearchProviderError extends Error {
    constructor({
        provider = "unknown",
        code = SEARCH_ERROR_CODES.NETWORK_ERROR,
        message = "Search provider error.",
        status = null,
        retryable = false,
        details = null,
        cause = null,
    }) {
        super(message);
        this.name = "SearchProviderError";
        this.provider = provider;
        this.code = code;
        this.status = status;
        this.retryable = Boolean(retryable);
        this.details = details;
        if (cause) this.cause = cause;
    }
}

export function cleanText(value, maxLength = 800) {
    const cleaned = String(value ?? "")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, " ")
        .trim();
    return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 3)}...` : cleaned;
}

export function validateResultUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return "";
    const trimmed = rawUrl.trim();
    if (!trimmed) return "";
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
        if (!parsed.hostname || !parsed.hostname.includes(".")) return "";
        if (parsed.username || parsed.password) return "";
        return parsed.href;
    } catch {
        return "";
    }
}

const TRACKING_PARAMS = new Set([
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "mc_cid",
    "mc_eid",
    "ref",
    "ref_src",
    "ref_url",
    "si",
    "spm",
]);

export function canonicalizeUrlForDedup(rawUrl) {
    const valid = validateResultUrl(rawUrl);
    if (!valid) return "";
    try {
        const parsed = new URL(valid);
        parsed.hash = "";
        parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
        for (const key of Array.from(parsed.searchParams.keys())) {
            const lower = key.toLowerCase();
            if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
                parsed.searchParams.delete(key);
            }
        }
        parsed.searchParams.sort();
        const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
        const search = parsed.searchParams.toString();
        return `${parsed.protocol}//${parsed.hostname}${pathname}${search ? `?${search}` : ""}`;
    } catch {
        return valid.toLowerCase();
    }
}

export function extractSourceDomain(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        return parsed.hostname.toLowerCase().replace(/^www\./, "");
    } catch {
        return "";
    }
}

export function normalizePublishedDate(rawDate) {
    if (!rawDate) return null;
    const str = String(rawDate).trim();
    if (!str) return null;
    const ts = Date.parse(str);
    if (!Number.isNaN(ts)) {
        return new Date(ts).toISOString();
    }
    return str.slice(0, 64);
}

export function normalizeSearchResult(raw, providerId, retrievedAt = new Date().toISOString()) {
    if (!raw || typeof raw !== "object") return null;
    const url = validateResultUrl(raw.url || raw.link || raw.href || "");
    if (!url) return null;

    const source = cleanText(raw.source || extractSourceDomain(url), 120) || extractSourceDomain(url);
    const title = cleanText(raw.title || "", 240);
    const snippet = cleanText(raw.snippet || raw.content || raw.description || "", 800);

    // Require a real title or snippet alongside the valid URL — never fabricate empty results
    if (!title && !snippet) return null;

    return {
        title: title || source,
        url,
        snippet,
        source,
        publishedDate: normalizePublishedDate(raw.publishedDate || raw.published_date || raw.date || raw.page_age || null),
        retrievedAt,
        provider: providerId,
    };
}

export function deduplicateSearchResults(items = [], maxResults = 10) {
    const byCanonical = new Map();
    for (const item of items) {
        if (!item || !item.url) continue;
        const canonical = canonicalizeUrlForDedup(item.url);
        if (!canonical) continue;

        if (!byCanonical.has(canonical)) {
            byCanonical.set(canonical, item);
        } else {
            // Merge richer snippet or publishedDate if the earlier entry lacked it
            const existing = byCanonical.get(canonical);
            if (!existing.snippet && item.snippet) existing.snippet = item.snippet;
            if (!existing.publishedDate && item.publishedDate) existing.publishedDate = item.publishedDate;
        }

        if (byCanonical.size >= maxResults) break;
    }
    return Array.from(byCanonical.values());
}

export function normalizeQueryKey(query) {
    return String(query || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
}
