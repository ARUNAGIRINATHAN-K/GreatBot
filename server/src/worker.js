import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { initQueues, stopQueues } from "./queues/queueManager.js";

async function startWorker() {
    console.info("[GreatBot Worker] Starting standalone background worker...");
    await connectDatabase();
    const { mode } = await initQueues({ startWorkers: true });
    console.info(`[GreatBot Worker] Ready (queue mode: ${mode})`);

    const shutdown = async (signal) => {
        console.info(`[GreatBot Worker] Received ${signal}, stopping worker gracefully...`);
        await stopQueues();
        await disconnectDatabase();
        process.exit(0);
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}

startWorker().catch((err) => {
    console.error("[GreatBot Worker] Fatal error:", err);
    process.exit(1);
});
