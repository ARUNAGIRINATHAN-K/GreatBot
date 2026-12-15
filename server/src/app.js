import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { getDatabaseMode } from "./config/database.js";
import { getQueueMode } from "./queues/queueManager.js";
import { getProviderCatalog } from "./ai/modelRouter.js";
import { getSocketServer } from "./sockets/socketServer.js";
import { blockNoSqlInjection } from "./middleware/validate.js";
import { apiRateLimiter } from "./middleware/rateLimit.js";
import { errorHandler } from "./middleware/errorHandler.js";
import apiV1Routes from "./routes/index.js";

export function isAllowedOrigin(origin, req) {
    if (!origin) return true;
    if (origin === env.clientUrl) return true;
    if (env.corsAllowedOrigins.includes(origin)) return true;
    try {
        const parsed = new URL(origin);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
        const requestHost = req?.headers?.["x-forwarded-host"] || req?.headers?.host;
        if (requestHost && parsed.host === String(requestHost).split(",")[0].trim()) return true;
        if (!env.isProd && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) return true;
    } catch {
        return false;
    }
    return false;
}

export function createApp() {
    const app = express();
    app.set("trust proxy", 1);

    app.use(
        helmet({
            contentSecurityPolicy: false,
            frameguard: false,
            crossOriginEmbedderPolicy: false,
        })
    );

    app.use(
        cors((req, callback) => {
            const origin = req.headers.origin;
            if (isAllowedOrigin(origin, req)) {
                return callback(null, { origin: true, credentials: true });
            }
            return callback(null, { origin: false });
        })
    );

    app.use(express.json({ limit: "2mb" }));
    app.use(express.urlencoded({ extended: true, limit: "2mb" }));
    app.use(cookieParser());
    app.use(blockNoSqlInjection);

    const handleHealth = (_req, res) => {
        res.json({
            status: "ok",
            service: "greatbot-api",
            timestamp: new Date().toISOString(),
        });
    };

    const handleReady = (_req, res) => {
        const providers = getProviderCatalog();
        res.json({
            status: "ready",
            database: getDatabaseMode(),
            queue: getQueueMode(),
            realtime: getSocketServer() ? "socketio" : "polling",
            serverless: env.isVercel,
            persistentAuthSecrets: Boolean(process.env.JWT_ACCESS_SECRET && process.env.JWT_REFRESH_SECRET),
            aiProvidersConfigured: providers.filter((p) => p.configured).map((p) => p.id),
            timestamp: new Date().toISOString(),
        });
    };

    // Health and readiness probes (root and /api-prefixed aliases)
    app.get("/health", handleHealth);
    app.get("/api/health", handleHealth);
    app.get("/ready", handleReady);
    app.get("/api/ready", handleReady);

    // Versioned REST API
    app.use("/api/v1", apiRateLimiter, apiV1Routes);

    // Unknown API routes return clean JSON 404
    app.use("/api", (_req, res) => {
        res.status(404).json({ error: "API endpoint not found." });
    });

    app.use(errorHandler);
    return app;
}
