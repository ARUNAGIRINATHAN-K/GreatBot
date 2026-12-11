import express from "express";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { computeNextRunAt, triggerScheduledJob } from "../modules/scheduler/schedulerService.js";
import { enqueueAgentTask } from "../queues/queueManager.js";
import { recordActivity } from "../modules/activity/activityService.js";

const router = express.Router();
router.use(requireAuth);

const scheduleSchema = z.object({
    agentId: z.string().min(1, "Please select an agent"),
    name: z.string().trim().min(2, "Schedule name is required").max(160),
    objective: z.string().trim().min(3, "Objective is required").max(4000),
    scheduleType: z.enum(["once", "cron", "interval"]).default("cron"),
    cronExpression: z.string().trim().max(80).optional().default("0 9 * * *"),
    intervalMinutes: z.number().int().min(1).max(43200).optional().default(60),
    runAt: z.string().nullable().optional(),
    timezone: z.string().trim().max(80).optional().default("UTC"),
    enabled: z.boolean().optional().default(true),
});

router.get("/", async (req, res, next) => {
    try {
        const schedules = await repos.scheduledJobs.find({ userId: req.user.id }, { sort: { createdAt: -1 } });
        const agents = await repos.agents.find({ userId: req.user.id });
        const agentMap = new Map(agents.map((a) => [String(a._id), { _id: a._id, name: a.name, avatar: a.avatar }]));
        return res.json({
            schedules: schedules.map((s) => ({ ...s, agent: agentMap.get(String(s.agentId)) || null })),
        });
    } catch (err) {
        return next(err);
    }
});

router.post("/", validateBody(scheduleSchema), async (req, res, next) => {
    try {
        const agent = await repos.agents.findOne({ _id: req.validatedBody.agentId, userId: req.user.id, deletedAt: null });
        if (!agent) return res.status(404).json({ error: "Selected agent not found." });

        const nextRunAt = req.validatedBody.enabled ? computeNextRunAt(req.validatedBody) : null;
        const schedule = await repos.scheduledJobs.create({
            ...req.validatedBody,
            userId: req.user.id,
            nextRunAt,
            runCount: 0,
        });

        await recordActivity({
            userId: req.user.id,
            agentId: agent._id,
            eventType: "schedule.created",
            severity: "success",
            description: `Created schedule "${schedule.name}" (${schedule.scheduleType})`,
        });

        return res.status(201).json({ schedule: { ...schedule, agent: { _id: agent._id, name: agent.name, avatar: agent.avatar } } });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.post("/:id/toggle", async (req, res, next) => {
    try {
        const existing = await repos.scheduledJobs.findOne({ _id: req.params.id, userId: req.user.id });
        if (!existing) return res.status(404).json({ error: "Schedule not found." });

        const enabled = !existing.enabled;
        const nextRunAt = enabled ? computeNextRunAt(existing) : null;
        const updated = await repos.scheduledJobs.updateOne(
            { _id: existing._id, userId: req.user.id },
            { $set: { enabled, nextRunAt } }
        );
        return res.json({ schedule: updated });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.post("/:id/run-now", async (req, res, next) => {
    try {
        const existing = await repos.scheduledJobs.findOne({ _id: req.params.id, userId: req.user.id });
        if (!existing) return res.status(404).json({ error: "Schedule not found." });

        const result = await triggerScheduledJob(existing, enqueueAgentTask);
        return res.status(201).json(result);
    } catch (err) {
        return next(err);
    }
});

router.delete("/:id", async (req, res, next) => {
    try {
        const result = await repos.scheduledJobs.deleteOne({ _id: req.params.id, userId: req.user.id });
        if (!result.deletedCount) return res.status(404).json({ error: "Schedule not found." });
        return res.json({ success: true });
    } catch (err) {
        return next(err);
    }
});

export default router;
