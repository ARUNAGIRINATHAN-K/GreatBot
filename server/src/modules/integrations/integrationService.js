import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { repos } from "../../db/repositories.js";
import { decryptSecret, encryptSecret } from "../../utils/crypto.js";
import { validateOutboundUrl } from "../../tools/ssrfGuard.js";

const oauthStates = new Map();

export const INTEGRATION_PROVIDERS = {
    gmail: {
        id: "gmail",
        name: "Gmail",
        description: "Search messages, read threads, and draft or send emails with approval.",
        category: "Communication",
        authType: "oauth2",
        scopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"],
        requiredEnvVars: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"],
        isConfigured: () => Boolean(env.googleClientId && env.googleClientSecret),
    },
    google_calendar: {
        id: "google_calendar",
        name: "Google Calendar",
        description: "Read upcoming events, check availability, and schedule meetings with approval.",
        category: "Productivity",
        authType: "oauth2",
        scopes: ["https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events"],
        requiredEnvVars: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"],
        isConfigured: () => Boolean(env.googleClientId && env.googleClientSecret),
    },
    google_drive: {
        id: "google_drive",
        name: "Google Drive",
        description: "Search documents, extract file summaries, and organize workspace assets.",
        category: "Storage",
        authType: "oauth2",
        scopes: ["https://www.googleapis.com/auth/drive.readonly"],
        requiredEnvVars: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"],
        isConfigured: () => Boolean(env.googleClientId && env.googleClientSecret),
    },
    github: {
        id: "github",
        name: "GitHub",
        description: "Inspect repositories, track pull requests, and create issues with approval.",
        category: "Engineering",
        authType: "oauth2",
        scopes: ["repo", "read:user"],
        requiredEnvVars: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
        isConfigured: () => Boolean(env.githubClientId && env.githubClientSecret),
    },
    http_api: {
        id: "http_api",
        name: "Generic HTTP API",
        description: "Connect approved REST endpoints with encrypted Bearer/API header authentication.",
        category: "Developer",
        authType: "api_config",
        scopes: ["http:read", "http:write"],
        requiredEnvVars: [],
        isConfigured: () => true,
    },
};

export function sanitizeIntegrationRecord(providerDef, record) {
    const envReady = providerDef.isConfigured();
    return {
        provider: providerDef.id,
        name: providerDef.name,
        description: providerDef.description,
        category: providerDef.category,
        authType: providerDef.authType,
        requiredEnvVars: providerDef.requiredEnvVars,
        serverConfigured: envReady,
        status: record?.status || (envReady ? "disconnected" : "needs_configuration"),
        accountLabel: record?.accountLabel || "",
        grantedScopes: record?.grantedScopes || [],
        config: record?.config?.baseUrl ? { baseUrl: record.config.baseUrl, headerName: record.config.headerName || "Authorization" } : {},
        lastSyncedAt: record?.lastSyncedAt || null,
        lastHealthCheckAt: record?.lastHealthCheckAt || null,
        lastError: record?.lastError || "",
        updatedAt: record?.updatedAt || null,
    };
}

export async function listUserIntegrations(userId) {
    const records = await repos.integrations.find({ userId: String(userId) });
    const byProvider = new Map(records.map((r) => [r.provider, r]));
    return Object.values(INTEGRATION_PROVIDERS).map((def) => sanitizeIntegrationRecord(def, byProvider.get(def.id)));
}

export async function startIntegrationConnect({ userId, provider, payload = {}, originUrl }) {
    const def = INTEGRATION_PROVIDERS[provider];
    if (!def) throw new Error(`Unsupported integration provider: ${provider}`);

    if (provider === "http_api") {
        const baseUrl = await validateOutboundUrl(payload.baseUrl, { skipDnsLookup: env.isTest });
        const headerName = String(payload.headerName || "Authorization").trim();
        const rawToken = String(payload.token || "").trim();

        const record = await repos.integrations.updateOne(
            { userId: String(userId), provider: "http_api" },
            {
                $set: {
                    status: "connected",
                    accountLabel: new URL(baseUrl).host,
                    grantedScopes: ["http:read", "http:write"],
                    encryptedAccessToken: rawToken ? encryptSecret(rawToken) : "",
                    config: { baseUrl, headerName },
                    lastSyncedAt: new Date().toISOString(),
                    lastError: "",
                },
            },
            { upsert: true }
        );
        return { mode: "connected", integration: sanitizeIntegrationRecord(def, record) };
    }

    if (!def.isConfigured()) {
        return {
            mode: "needs_configuration",
            provider: def.id,
            message: `${def.name} requires server OAuth credentials (${def.requiredEnvVars.join(", ")}) to be configured in the server environment.`,
            requiredEnvVars: def.requiredEnvVars,
        };
    }

    const state = crypto.randomBytes(24).toString("hex");
    oauthStates.set(state, { userId: String(userId), provider, expiresAt: Date.now() + 10 * 60 * 1000 });

    const baseOrigin = originUrl || env.clientUrl;
    if (provider === "github") {
        const redirectUri = env.githubRedirectUri || `${baseOrigin}/api/v1/integrations/github/callback`;
        const url = new URL("https://github.com/login/oauth/authorize");
        url.searchParams.set("client_id", env.githubClientId);
        url.searchParams.set("redirect_uri", redirectUri);
        url.searchParams.set("scope", def.scopes.join(" "));
        url.searchParams.set("state", state);
        return { mode: "oauth_redirect", authorizationUrl: url.toString() };
    }

    const redirectUri = env.googleRedirectUri || `${baseOrigin}/api/v1/integrations/${provider}/callback`;
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", env.googleClientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("scope", def.scopes.join(" "));
    url.searchParams.set("state", state);
    return { mode: "oauth_redirect", authorizationUrl: url.toString() };
}

export async function handleOAuthCallback({ provider, code, state, originUrl }) {
    const def = INTEGRATION_PROVIDERS[provider];
    if (!def) throw new Error("Unsupported provider.");

    const saved = oauthStates.get(state);
    oauthStates.delete(state);
    if (!saved || saved.provider !== provider || saved.expiresAt < Date.now()) {
        throw new Error("Invalid or expired OAuth state parameter.");
    }
    if (!code) throw new Error("Missing authorization code.");

    const baseOrigin = originUrl || env.clientUrl;
    let accessToken = "";
    let refreshToken = "";
    let expiresAt = null;
    let grantedScopes = def.scopes;

    if (provider === "github") {
        const res = await fetch("https://github.com/login/oauth/access_token", {
            method: "POST",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({
                client_id: env.githubClientId,
                client_secret: env.githubClientSecret,
                code,
            }),
        });
        const data = await res.json();
        if (!data.access_token) throw new Error(data.error_description || "GitHub token exchange failed.");
        accessToken = data.access_token;
        if (data.scope) grantedScopes = data.scope.split(",").map((s) => s.trim()).filter(Boolean);
    } else {
        const redirectUri = env.googleRedirectUri || `${baseOrigin}/api/v1/integrations/${provider}/callback`;
        const res = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: env.googleClientId,
                client_secret: env.googleClientSecret,
                code,
                redirect_uri: redirectUri,
                grant_type: "authorization_code",
            }),
        });
        const data = await res.json();
        if (!data.access_token) throw new Error(data.error_description || "Google token exchange failed.");
        accessToken = data.access_token;
        refreshToken = data.refresh_token || "";
        if (data.expires_in) expiresAt = new Date(Date.now() + Number(data.expires_in) * 1000).toISOString();
        if (data.scope) grantedScopes = data.scope.split(" ").filter(Boolean);
    }

    const record = await repos.integrations.updateOne(
        { userId: saved.userId, provider },
        {
            $set: {
                status: "connected",
                grantedScopes,
                encryptedAccessToken: encryptSecret(accessToken),
                encryptedRefreshToken: refreshToken ? encryptSecret(refreshToken) : "",
                tokenExpiresAt: expiresAt,
                lastSyncedAt: new Date().toISOString(),
                lastError: "",
            },
        },
        { upsert: true }
    );

    return sanitizeIntegrationRecord(def, record);
}

export async function getDecryptedIntegrationCredentials(userId, provider) {
    const record = await repos.integrations.findOne({ userId: String(userId), provider });
    if (!record || record.status !== "connected") return null;
    return {
        ...record,
        accessToken: record.encryptedAccessToken ? decryptSecret(record.encryptedAccessToken) : "",
        refreshToken: record.encryptedRefreshToken ? decryptSecret(record.encryptedRefreshToken) : "",
    };
}

export async function checkIntegrationHealth(userId, provider) {
    const def = INTEGRATION_PROVIDERS[provider];
    if (!def) throw new Error("Unsupported provider.");
    const record = await repos.integrations.findOne({ userId: String(userId), provider });
    const now = new Date().toISOString();

    if (!record || record.status !== "connected") {
        return {
            healthy: false,
            status: def.isConfigured() ? "disconnected" : "needs_configuration",
            checkedAt: now,
            message: def.isConfigured()
                ? `${def.name} is not connected yet.`
                : `${def.name} requires server environment variables: ${def.requiredEnvVars.join(", ")}.`,
        };
    }

    const tokenExpired = record.tokenExpiresAt && Date.parse(record.tokenExpiresAt) < Date.now();
    await repos.integrations.updateOne(
        { userId: String(userId), provider },
        { $set: { lastHealthCheckAt: now, lastError: tokenExpired ? "Access token expired; reconnect required." : "" } }
    );

    return {
        healthy: !tokenExpired,
        status: tokenExpired ? "error" : "connected",
        checkedAt: now,
        message: tokenExpired ? "Access token expired; please reconnect." : `${def.name} connection is healthy.`,
    };
}

export async function disconnectIntegration(userId, provider) {
    const def = INTEGRATION_PROVIDERS[provider];
    if (!def) throw new Error("Unsupported provider.");
    await repos.integrations.updateOne(
        { userId: String(userId), provider },
        {
            $set: {
                status: def.isConfigured() ? "disconnected" : "needs_configuration",
                accountLabel: "",
                grantedScopes: [],
                encryptedAccessToken: "",
                encryptedRefreshToken: "",
                tokenExpiresAt: null,
                config: {},
                lastError: "",
            },
        },
        { upsert: true }
    );
    const updated = await repos.integrations.findOne({ userId: String(userId), provider });
    return sanitizeIntegrationRecord(def, updated);
}
