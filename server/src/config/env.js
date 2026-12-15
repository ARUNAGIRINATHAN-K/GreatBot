import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config();

// Ephemeral in-memory fallback secrets when env vars are unset in local dev
const ephemeralAccessSecret = crypto.randomBytes(32).toString("hex");
const ephemeralRefreshSecret = crypto.randomBytes(32).toString("hex");
const ephemeralEncryptionKey = crypto.randomBytes(32).toString("hex");
const ephemeralWebhookSecret = crypto.randomBytes(32).toString("hex");

const isVercel = process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV);
const rootDir = process.cwd();
const defaultDataDir = isVercel ? path.join(os.tmpdir(), "greatbot-data") : path.join(rootDir, ".greatbot-data");
const dataDir = path.resolve(process.env.GREATBOT_DATA_DIR || defaultDataDir);

function resolveClientUrl() {
    if (process.env.CLIENT_URL) return process.env.CLIENT_URL.trim();
    const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    if (vercelHost) {
        return vercelHost.startsWith("http") ? vercelHost : `https://${vercelHost}`;
    }
    return "http://localhost:3000";
}

export const env = {
    nodeEnv: process.env.NODE_ENV || "development",
    isProd: process.env.NODE_ENV === "production",
    isTest: process.env.NODE_ENV === "test",
    isVercel,
    port: Number(process.env.PORT || 3000),
    clientUrl: resolveClientUrl(),
    corsAllowedOrigins: (process.env.CORS_ALLOWED_ORIGINS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    dataDir,
    filesDir: path.join(dataDir, "files"),
    mongodbUri: (process.env.MONGODB_URI || "").trim(),
    redisUrl: (process.env.REDIS_URL || "").trim(),
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET || ephemeralAccessSecret,
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || ephemeralRefreshSecret,
    jwtAccessTtl: process.env.JWT_ACCESS_TTL || "15m",
    jwtRefreshTtl: process.env.JWT_REFRESH_TTL || "7d",
    encryptionKey: process.env.ENCRYPTION_KEY || ephemeralEncryptionKey,
    webhookSecret: process.env.WEBHOOK_SECRET || ephemeralWebhookSecret,

    // AI Providers (server-side process.env only)
    geminiApiKey: (process.env.GEMINI_API_KEY || "").trim(),
    geminiModel: (process.env.GEMINI_MODEL || "gemini-4-hydrogen").trim(),
    geminiEmbeddingModel: (process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-2").trim(),
    groqApiKey: (process.env.GROQ_API_KEY || "").trim(),
    groqModel: (process.env.GROQ_MODEL || "openai/gpt-oss-20b").trim(),
    openaiApiKey: (process.env.OPENAI_API_KEY || "").trim(),
    openaiModel: (process.env.OPENAI_MODEL || "gpt-4o-mini").trim(),
    anthropicApiKey: (process.env.ANTHROPIC_API_KEY || "").trim(),
    anthropicModel: (process.env.ANTHROPIC_MODEL || "claude-3-5-sonnet-latest").trim(),

    // Dedicated Image Generation Providers (server-side process.env only)
    openaiImageModel: (process.env.OPENAI_IMAGE_MODEL || "gpt-image-1").trim(),
    geminiImageModel: (process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-lite-image").trim(),
    stabilityApiKey: (process.env.STABILITY_API_KEY || "").trim(),
    stabilityImageModel: (process.env.STABILITY_IMAGE_MODEL || "stable-image-core").trim(),

    // Web Search Providers (server-side process.env only)
    searchProvider: (process.env.SEARCH_PROVIDER || "auto").trim().toLowerCase(),
    searchFallbackProviders: (process.env.SEARCH_FALLBACK_PROVIDERS || "tavily,brave,exa,serper,searxng,duckduckgo")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    tavilyApiKey: (process.env.TAVILY_API_KEY || "").trim(),
    braveSearchApiKey: (process.env.BRAVE_SEARCH_API_KEY || "").trim(),
    exaApiKey: (process.env.EXA_API_KEY || "").trim(),
    serperApiKey: (process.env.SERPER_API_KEY || "").trim(),
    searxngBaseUrl: (process.env.SEARXNG_BASE_URL || "").trim().replace(/\/+$/, ""),
    duckduckgoEnabled: (process.env.DUCKDUCKGO_ENABLED || "true").trim().toLowerCase() !== "false",
    searchTimeoutMs: Number(process.env.SEARCH_TIMEOUT_MS || 12_000),
    searchMaxRetries: Math.max(1, Math.min(4, Number(process.env.SEARCH_MAX_RETRIES || 2))),

    // OAuth Integrations (server-side process.env only)
    googleClientId: (process.env.GOOGLE_CLIENT_ID || "").trim(),
    googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET || "").trim(),
    googleRedirectUri: (process.env.GOOGLE_REDIRECT_URI || "").trim(),
    githubClientId: (process.env.GITHUB_CLIENT_ID || "").trim(),
    githubClientSecret: (process.env.GITHUB_CLIENT_SECRET || "").trim(),
    githubRedirectUri: (process.env.GITHUB_REDIRECT_URI || "").trim(),

    // Runtime & Worker Limits
    maxConcurrentTasksPerUser: Number(process.env.MAX_CONCURRENT_TASKS_PER_USER || 6),
    maxSubtasksPerParent: Number(process.env.MAX_SUBTASKS_PER_PARENT || 8),
    maxDelegationDepth: Number(process.env.MAX_DELEGATION_DEPTH || 2),
    maxTaskSteps: Number(process.env.MAX_TASK_STEPS || 12),
    taskTimeoutMs: Number(process.env.TASK_TIMEOUT_MS || 600_000),
    toolTimeoutMs: Number(process.env.TOOL_TIMEOUT_MS || 30_000),
    approvalTtlMs: Number(process.env.APPROVAL_TTL_MS || 24 * 60 * 60 * 1000),
    leaseDurationMs: Number(process.env.WORKER_LEASE_MS || 120_000),
    schedulerPollMs: Number(process.env.SCHEDULER_POLL_MS || 15_000),
};
