import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { getDatabaseMode } from "./config/database.js";
import { getQueueMode } from "./queues/queueManager.js";
import { getProviderCatalog } from "./ai/modelRouter.js";
import { blockNoSqlInjection } from "./middleware/validate.js";
import { apiRateLimiter } from "./middleware/rateLimit.js";
import { errorHandler } from "./middleware/errorHandler.js";
import apiV1Routes from "./routes/index.js";

function isAllowedOrigin(origin) {
    if (!origin) return true;
    if (origin === env.clientUrl) return true;
    try {
        const parsed = new URL(origin);
        if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") return true;
        if (parsed.hostname.endsWith(".run.app")) return true;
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
        cors({
            origin: (origin, callback) => {
                if (isAllowedOrigin(origin)) return callback(null, true);
                return callback(null, false);
            },
            credentials: true,
        })
    );

    app.use(express.json({ limit: "2mb" }));
    app.use(express.urlencoded({ extended: true, limit: "2mb" }));
    app.use(cookieParser());
    app.use(blockNoSqlInjection);

    // Health and readiness probes
    app.get("/health", (_req, res) => {
        res.json({
            status: "ok",
            service: "greatbot-api",
            timestamp: new Date().toISOString(),
        });
    });

    app.get("/ready", (_req, res) => {
        const providers = getProviderCatalog();
        res.json({
            status: "ready",
            database: getDatabaseMode(),
            queue: getQueueMode(),
            aiProvidersConfigured: providers.filter((p) => p.configured).map((p) => p.id),
            timestamp: new Date().toISOString(),
        });
    });

    // Versioned REST API
    app.use("/api/v1", apiRateLimiter, apiV1Routes);

    // Unknown API routes return clean JSON 404
    app.use("/api", (_req, res) => {
        res.status(404).json({ error: "API endpoint not found." });
    });

    app.use(errorHandler);
    return app;
}
