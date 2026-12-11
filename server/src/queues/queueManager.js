import IORedis from "ioredis";
import { Queue, Worker } from "bullmq";
import { env } from "../config/env.js";
import { executeTask } from "../runtime/orchestrator.js";
import { recoverStaleTasks } from "../runtime/checkpointManager.js";
import { processDueScheduledJobs } from "../modules/scheduler/schedulerService.js";
import { expireStaleApprovals } from "../modules/approvals/approvalService.js";

let queueMode = "local"; // "bullmq" | "local"
let redisConnection = null;
let queues = {};
let workers = [];
let schedulerTimer = null;
const localInFlight = new Set();

export function getQueueMode() {
    return queueMode;
}

export async function enqueueAgentTask(taskId) {
    const id = String(taskId);
    if (queueMode === "bullmq" && queues.agentTasks) {
        await queues.agentTasks.add("execute-task", { taskId: id }, {
            jobId: `task-${id}-${Date.now()}`,
            attempts: 2,
            backoff: { type: "exponential", delay: 3000 },
            removeOnComplete: 100,
            removeOnFail: 100,
        });
        return { mode: "bullmq", taskId: id };
    }

    if (localInFlight.has(id)) {
        return { mode: "local", taskId: id, duplicate: true };
    }
    localInFlight.add(id);

    // Run asynchronously in background without blocking HTTP response
    setImmediate(async () => {
        try {
            await executeTask(id);
        } catch (err) {
            if (!env.isTest) {
                console.error(`[GreatBot Worker] Task ${id} execution error:`, err.message);
            }
        } finally {
            localInFlight.delete(id);
        }
    });

    return { mode: "local", taskId: id };
}

export async function initQueues({ startWorkers = true } = {}) {
    if (env.redisUrl && !env.isTest) {
        try {
            redisConnection = new IORedis(env.redisUrl, {
                maxRetriesPerRequest: null,
                connectTimeout: 3000,
                lazyConnect: true,
            });
            await redisConnection.connect();
            await redisConnection.ping();

            queues = {
                agentTasks: new Queue("agent-tasks", { connection: redisConnection }),
                scheduledJobs: new Queue("scheduled-jobs", { connection: redisConnection }),
                events: new Queue("events", { connection: redisConnection }),
                memory: new Queue("memory", { connection: redisConnection }),
                notifications: new Queue("notifications", { connection: redisConnection }),
            };

            if (startWorkers) {
                const taskWorker = new Worker(
                    "agent-tasks",
                    async (job) => executeTask(job.data.taskId),
                    { connection: redisConnection, concurrency: 4 }
                );
                workers.push(taskWorker);
            }

            queueMode = "bullmq";
            console.info("[GreatBot Queue] Connected to Redis/BullMQ");
        } catch (err) {
            queueMode = "local";
            if (redisConnection) {
                redisConnection.disconnect();
                redisConnection = null;
            }
            console.warn(`[GreatBot Queue] Redis unreachable (${err.message}) — using durable in-process worker`);
        }
    } else {
        queueMode = "local";
        if (!env.isTest) {
            console.info("[GreatBot Queue] REDIS_URL not set — using durable in-process background worker");
        }
    }

    // Startup recovery for interrupted tasks
    if (startWorkers) {
        const recovered = await recoverStaleTasks(enqueueAgentTask);
        if (recovered.length > 0 && !env.isTest) {
            console.info(`[GreatBot Worker] Recovered ${recovered.length} interrupted task(s) from checkpoint`);
        }

        if (!env.isTest && !schedulerTimer) {
            schedulerTimer = setInterval(async () => {
                try {
                    await processDueScheduledJobs(enqueueAgentTask);
                    await expireStaleApprovals();
                } catch (err) {
                    console.error("[GreatBot Scheduler] Tick error:", err.message);
                }
            }, env.schedulerPollMs);
            schedulerTimer.unref?.();
        }
    }

    return { mode: queueMode };
}

export async function stopQueues() {
    if (schedulerTimer) {
        clearInterval(schedulerTimer);
        schedulerTimer = null;
    }
    for (const w of workers) {
        await w.close().catch(() => {});
    }
    workers = [];
    for (const q of Object.values(queues)) {
        await q.close().catch(() => {});
    }
    queues = {};
    if (redisConnection) {
        await redisConnection.quit().catch(() => redisConnection.disconnect());
        redisConnection = null;
    }
}
