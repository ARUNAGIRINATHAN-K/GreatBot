import express from "express";
import { env } from "./config/env.js";
import { connectDatabase, getDatabaseMode } from "./config/database.js";
import { initQueues } from "./queues/queueManager.js";
import { createApp } from "./app.js";

let initPromise = null;

function ensureInitialized() {
    if (!initPromise) {
        initPromise = (async () => {
            await connectDatabase();
            if (env.isVercel) {
                if (getDatabaseMode() !== "mongodb") {
                    console.warn(
                        "[GreatBot Vercel] MONGODB_URI is not configured or unreachable. Serverless /tmp storage is isolated per instance, which will cause 401 errors across requests."
                    );
                }
                if (!process.env.JWT_ACCESS_SECRET || !process.env.JWT_REFRESH_SECRET) {
                    console.warn(
                        "[GreatBot Vercel] JWT_ACCESS_SECRET and JWT_REFRESH_SECRET are not configured. Ephemeral per-instance JWT secrets will cause 401 errors across serverless instances."
                    );
                }
            }
            // Do not start long-lived BullMQ workers or polling intervals inside serverless functions
            await initQueues({ startWorkers: false });
        })().catch((err) => {
            initPromise = null;
            throw err;
        });
    }
    return initPromise;
}

const app = express();

app.use(async (_req, _res, next) => {
    try {
        await ensureInitialized();
        return next();
    } catch (err) {
        return next(err);
    }
});

app.use(createApp());

export default app;
