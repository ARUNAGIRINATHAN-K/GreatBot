import dns from "node:dns/promises";
import net from "node:net";

const BLOCKED_HOSTNAMES = new Set([
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "metadata",
    "0.0.0.0",
    "::1",
    "::",
]);

export function isPrivateIp(ip) {
    if (!ip || typeof ip !== "string") return true;
    const clean = ip.trim().toLowerCase();

    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
    if (clean.startsWith("::ffff:")) {
        return isPrivateIp(clean.slice(7));
    }

    if (net.isIPv4(clean)) {
        const parts = clean.split(".").map((n) => Number.parseInt(n, 10));
        if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
        const [a, b] = parts;
        if (a === 0) return true;                          // 0.0.0.0/8
        if (a === 10) return true;                         // 10.0.0.0/8
        if (a === 127) return true;                        // 127.0.0.0/8 loopback
        if (a === 169 && b === 254) return true;           // 169.254.0.0/16 link-local / cloud metadata
        if (a === 172 && b >= 16 && b <= 31) return true;  // 172.16.0.0/12
        if (a === 192 && b === 168) return true;           // 192.168.0.0/16
        if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
        if (a >= 224) return true;                         // Multicast / reserved
        return false;
    }

    if (net.isIPv6(clean)) {
        if (clean === "::1" || clean === "::") return true;
        if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA fc00::/7
        if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) return true; // Link-local fe80::/10
        if (clean.startsWith("ff")) return true; // Multicast
        return false;
    }

    return true;
}

export async function validateOutboundUrl(rawUrl, options = {}) {
    const { skipDnsLookup = false } = options;
    let parsed;
    try {
        parsed = new URL(String(rawUrl || "").trim());
    } catch {
        throw new Error("Invalid URL format.");
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error(`Protocol "${parsed.protocol}" is not permitted. Only http and https are allowed.`);
    }

    if (parsed.username || parsed.password) {
        throw new Error("URLs containing embedded credentials are not permitted.");
    }

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
        !host ||
        BLOCKED_HOSTNAMES.has(host) ||
        host.endsWith(".local") ||
        host.endsWith(".internal") ||
        host.endsWith(".localhost") ||
        host.endsWith(".arpa")
    ) {
        throw new Error(`Access to internal or reserved host "${host}" is blocked.`);
    }

    if (net.isIP(host)) {
        if (isPrivateIp(host)) {
            throw new Error(`Access to private or loopback IP "${host}" is blocked.`);
        }
        return parsed.toString();
    }

    if (!skipDnsLookup) {
        let records;
        try {
            records = await dns.lookup(host, { all: true });
        } catch {
            throw new Error(`Unable to resolve hostname "${host}".`);
        }
        if (!records || records.length === 0) {
            throw new Error(`Hostname "${host}" resolved to no addresses.`);
        }
        for (const rec of records) {
            if (isPrivateIp(rec.address)) {
                throw new Error(`Hostname "${host}" resolved to blocked private IP "${rec.address}".`);
            }
        }
    }

    return parsed.toString();
}

export function sanitizeOutboundHeaders(rawHeaders) {
    const headers = {};
    if (rawHeaders && typeof rawHeaders === "object") {
        for (const [k, v] of Object.entries(rawHeaders)) {
            const lower = k.toLowerCase();
            if (!["host", "cookie", "authorization", "proxy-authorization", "x-forwarded-for"].includes(lower)) {
                headers[k] = String(v);
            }
        }
    }
    return headers;
}

export async function safeFetch(rawUrl, options = {}) {
    const {
        method = "GET",
        headers = {},
        body,
        timeoutMs = 15_000,
        maxRedirects = 5,
        maxBytes = 512 * 1024,
        signal,
    } = options;

    let currentUrl = await validateOutboundUrl(rawUrl);
    const safeHeaders = {
        "User-Agent": "GreatBot-Agent/1.0",
        ...sanitizeOutboundHeaders(headers),
    };

    for (let hop = 0; hop <= maxRedirects; hop++) {
        const timeoutSignal = AbortSignal.timeout(timeoutMs);
        const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

        const res = await fetch(currentUrl, {
            method,
            headers: safeHeaders,
            body: ["POST", "PUT", "PATCH"].includes(method.toUpperCase()) ? body : undefined,
            redirect: "manual",
            signal: combinedSignal,
        });

        if ([301, 302, 303, 307, 308].includes(res.status)) {
            const location = res.headers.get("location");
            if (!location) throw new Error("Redirect response missing Location header.");
            if (hop === maxRedirects) throw new Error("Too many redirects.");
            const nextUrl = new URL(location, currentUrl).toString();
            currentUrl = await validateOutboundUrl(nextUrl);
            continue;
        }

        const reader = res.body?.getReader?.();
        const chunks = [];
        let received = 0;
        let truncated = false;

        if (reader) {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                received += value.byteLength;
                if (received > maxBytes) {
                    chunks.push(value.slice(0, Math.max(0, value.byteLength - (received - maxBytes))));
                    truncated = true;
                    await reader.cancel();
                    break;
                }
                chunks.push(value);
            }
        }

        const text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
        return {
            url: currentUrl,
            status: res.status,
            ok: res.ok,
            contentType: res.headers.get("content-type") || "",
            text,
            truncated,
        };
    }

    throw new Error("Exceeded redirect limit.");
}
