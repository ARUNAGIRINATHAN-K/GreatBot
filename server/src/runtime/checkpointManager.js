import os from "node:os";
import { env } from "../config/env.js";
import { repos } from "../db/repositories.js";
import { STATES } from "./stateMachine.js";

const WORKER_ID = `${os.hostname()}-${process.pid}`;

export function getWorkerId() {
    return WORKER_ID;
}

export async function acquireTaskLease(taskId) {
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + env.leaseDurationMs).toISOString();
    return repos.tasks.updateOne(
        { _id: String(taskId) },
        {
            $set: {
                leaseOwner: WORKER_ID,
                leaseExpiresAt,
                lastHeartbeatAt: now.toISOString(),
            },
        }
    );
}

export async function heartbeatTaskLease(taskId) {
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + env.leaseDurationMs).toISOString();
    return repos.tasks.updateOne(
        { _id: String(taskId) },
        {
            $set: {
                leaseExpiresAt,
                lastHeartbeatAt: now.toISOString(),
            },
        }
    );
}

export async function releaseTaskLease(taskId) {
    return repos.tasks.updateOne(
        { _id: String(taskId) },
        {
            $set: {
                leaseOwner: null,
                leaseExpiresAt: null,
            },
        }
    );
}

export async function saveTaskCheckpoint(taskId, checkpointData) {
    return repos.tasks.updateOne(
        { _id: String(taskId) },
        {
            $set: {
                checkpoint: {
                    ...checkpointData,
                    savedAt: new Date().toISOString(),
                },
            },
        }
    );
}

export async function recoverStaleTasks(enqueueTaskFn) {
    const nowIso = new Date().toISOString();
    const active = await repos.tasks.find({
        status: { $in: [STATES.RUNNING, STATES.PLANNING] },
    });

    const recovered = [];
    for (const task of active) {
        const leaseExpired = !task.leaseExpiresAt || Date.parse(task.leaseExpiresAt) < Date.parse(nowIso);
        if (!leaseExpired) continue;

        const retryCount = (task.retryCount || 0) + 1;
        const maxRetries = task.maxRetries ?? 2;
        const canResume = Boolean(task.checkpoint) && retryCount <= maxRetries;

        if (canResume) {
            await repos.tasks.updateOne(
                { _id: task._id },
                {
                    $set: {
                        status: STATES.QUEUED,
                        retryCount,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                    },
                    $push: {
                        executionLogs: {
                            type: "recovery",
                            message: `Recovered interrupted task from checkpoint (attempt ${retryCount}/${maxRetries}).`,
                            timestamp: nowIso,
                        },
                    },
                }
            );
            recovered.push({ taskId: task._id, action: "requeued" });
            if (enqueueTaskFn) await enqueueTaskFn(task._id);
        } else {
            await repos.tasks.updateOne(
                { _id: task._id },
                {
                    $set: {
                        status: STATES.FAILED,
                        error: "Task interrupted during worker restart and exceeded recovery retry limit.",
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        completedAt: nowIso,
                    },
                    $push: {
                        executionLogs: {
                            type: "failed",
                            message: "Worker recovery marked task as failed to avoid repeating non-idempotent steps.",
                            timestamp: nowIso,
                        },
                    },
                }
            );
            recovered.push({ taskId: task._id, action: "failed" });
        }
    }

    return recovered;
}
