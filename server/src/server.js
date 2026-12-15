import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { initQueues, stopQueues } from "./queues/queueManager.js";
import { initSocketServer } from "./sockets/socketServer.js";
import { createApp, isAllowedOrigin } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const clientDir = path.join(rootDir, "client");
const clientDistDir = path.join(clientDir, "dist");

async function loadViteModule() {
    const clientViteEntry = path.join(clientDir, "node_modules/vite/dist/node/index.js");
    if (fs.existsSync(clientViteEntry)) {
        return import(pathToFileURL(clientViteEntry).href);
    }
    return import("vite");
}

async function startServer() {
    await connectDatabase();
    await initQueues({ startWorkers: process.env.DISABLE_EMBEDDED_WORKER !== "true" });

    const app = createApp();
    const httpServer = http.createServer(app);
    initSocketServer(httpServer, (origin, callback) => {
        if (isAllowedOrigin(origin, null)) {
            return callback(null, true);
        }
        return callback(new Error("Origin not allowed"), false);
    });

    const useProdStatic = env.isProd || process.env.SERVE_STATIC === "true";

    if (!useProdStatic && fs.existsSync(path.join(clientDir, "index.html"))) {
        const { createServer: createViteServer } = await loadViteModule();
        const vite = await createViteServer({
            root: clientDir,
            configFile: path.join(clientDir, "vite.config.js"),
            server: {
                middlewareMode: true,
                hmr: false,
                allowedHosts: true,
            },
            appType: "spa",
        });
        app.use(vite.middlewares);
    } else if (fs.existsSync(clientDistDir)) {
        app.use(express.static(clientDistDir));
        app.use((req, res, next) => {
            if (req.method !== "GET" || req.path.startsWith("/api")) return next();
            return res.sendFile(path.join(clientDistDir, "index.html"));
        });
    }

    httpServer.listen(env.port, "0.0.0.0", () => {
        console.info(`[GreatBot] Server listening on http://0.0.0.0:${env.port} (${env.nodeEnv})`);
    });

    const shutdown = async (signal) => {
        console.info(`[GreatBot] Received ${signal}, shutting down gracefully...`);
        await stopQueues();
        await disconnectDatabase();
        httpServer.close(() => process.exit(0));
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}

startServer().catch((err) => {
    console.error("[GreatBot] Fatal startup error:", err);
    process.exit(1);
});
