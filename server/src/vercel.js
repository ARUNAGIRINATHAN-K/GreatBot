import express from "express";
import { connectDatabase } from "./config/database.js";
import { initQueues } from "./queues/queueManager.js";
import { createApp } from "./app.js";

let initPromise = null;

function ensureInitialized() {
    if (!initPromise) {
        initPromise = (async () => {
            await connectDatabase();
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
