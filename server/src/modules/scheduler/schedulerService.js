import { CronExpressionParser } from "cron-parser";
import { repos } from "../../db/repositories.js";
import { STATES } from "../../runtime/stateMachine.js";
import { createNotification, recordActivity } from "../activity/activityService.js";
import { emitToUser } from "../../sockets/socketServer.js";

export function computeNextRunAt({ scheduleType, cronExpression, intervalMinutes, runAt, timezone = "UTC" }, fromDate = new Date()) {
    if (scheduleType === "once") {
        if (!runAt) return null;
        const ts = Date.parse(runAt);
        if (Number.isNaN(ts)) throw new Error("Invalid runAt timestamp for one-time schedule.");
        return ts > fromDate.getTime() ? new Date(ts).toISOString() : null;
    }

    if (scheduleType === "interval") {
        const mins = Math.max(1, Number(intervalMinutes) || 60);
        return new Date(fromDate.getTime() + mins * 60 * 1000).toISOString();
    }

    // Default: cron
    const expr = String(cronExpression || "0 9 * * *").trim();
    try {
        const parsed = CronExpressionParser.parse(expr, {
            currentDate: fromDate,
            tz: timezone || "UTC",
        });
        return parsed.next().toDate().toISOString();
    } catch (err) {
        throw new Error(`Invalid cron expression "${expr}": ${err.message}`);
    }
}

export async function triggerScheduledJob(job, enqueueTaskFn) {
    const now = new Date();
    const nowIso = now.toISOString();

    const task = await repos.tasks.create({
        userId: String(job.userId),
        agentId: String(job.agentId),
        scheduleId: String(job._id),
        triggerSource: "schedule",
        title: `[Scheduled] ${job.name}`,
        objective: job.objective,
        description: job.objective,
        status: STATES.QUEUED,
        priority: "normal",
        executionLogs: [
            {
                type: "scheduled",
                message: `Triggered by schedule "${job.name}" (${job.scheduleType}).`,
                timestamp: nowIso,
            },
        ],
    });

    let nextRunAt = null;
    let enabled = job.enabled;
    if (job.scheduleType === "once") {
        enabled = false;
        nextRunAt = null;
    } else {
        try {
            nextRunAt = computeNextRunAt(job, now);
        } catch {
            enabled = false;
        }
    }

    const updatedJob = await repos.scheduledJobs.updateOne(
        { _id: job._id },
        {
            $set: {
                enabled,
                lastRunAt: nowIso,
                lastTaskId: task._id,
                nextRunAt,
            },
            $inc: { runCount: 1 },
        }
    );

    emitToUser(job.userId, "schedule:triggered", { schedule: updatedJob, task });
    emitToUser(job.userId, "task:updated", task);

    await recordActivity({
        userId: job.userId,
        agentId: job.agentId,
        taskId: task._id,
        eventType: "schedule.triggered",
        description: `Scheduled job "${job.name}" woke agent and created task`,
        metadata: { scheduleId: job._id },
    });

    await createNotification({
        userId: job.userId,
        title: `Scheduled Run Started: ${job.name}`,
        message: `Your scheduled job "${job.name}" is now running in the background.`,
        category: "schedule",
        relatedTaskId: task._id,
        actionUrl: `/tasks/${task._id}`,
    });

    if (enqueueTaskFn) {
        await enqueueTaskFn(task._id);
    }

    return { schedule: updatedJob, task };
}

export async function processDueScheduledJobs(enqueueTaskFn) {
    const nowIso = new Date().toISOString();
    const dueJobs = await repos.scheduledJobs.find({
        enabled: true,
        nextRunAt: { $lte: nowIso },
    });

    const triggered = [];
    for (const job of dueJobs) {
        if (!job.nextRunAt) continue;
        const result = await triggerScheduledJob(job, enqueueTaskFn);
        triggered.push(result);
    }
    return triggered;
}
