import express from "express";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { verifyHmacSignature } from "../utils/crypto.js";
import { webhookRateLimiter } from "../middleware/rateLimit.js";
import { validateBody } from "../middleware/validate.js";
import { STATES } from "../runtime/stateMachine.js";
import { enqueueAgentTask } from "../queues/queueManager.js";
import { recordActivity } from "../modules/activity/activityService.js";

const router = express.Router();

const webhookPayloadSchema = z.object({
    event: z.string().trim().min(1).max(120).optional().default("external.event"),
    title: z.string().trim().max(200).optional(),
    objective: z.string().trim().min(2).max(4000),
    metadata: z.record(z.string(), z.any()).optional().default({}),
});

router.post("/:agentId", webhookRateLimiter, validateBody(webhookPayloadSchema), async (req, res, next) => {
    try {
        const signature = req.headers["x-greatbot-signature"];
        if (!verifyHmacSignature(req.body, String(signature || ""))) {
            return res.status(401).json({ error: "Invalid webhook signature." });
        }

        const agent = await repos.agents.findOne({ _id: req.params.agentId, deletedAt: null });
        if (!agent) return res.status(404).json({ error: "Target agent not found." });
        if (agent.status === "paused") {
            return res.status(409).json({ error: "Target agent is paused." });
        }

        const { event, title, objective } = req.validatedBody;
        const task = await repos.tasks.create({
            userId: agent.userId,
            agentId: agent._id,
            triggerSource: "webhook",
            title: title || `[Webhook: ${event}] ${objective.slice(0, 80)}`,
            objective,
            description: objective,
            status: STATES.QUEUED,
            priority: "normal",
            executionLogs: [
                { type: "webhook", message: `Triggered by signed webhook event "${event}".`, timestamp: new Date().toISOString() },
            ],
        });

        await recordActivity({
            userId: agent.userId,
            agentId: agent._id,
            taskId: task._id,
            eventType: "webhook.received",
            description: `Signed webhook "${event}" queued task for ${agent.name}`,
        });

        await enqueueAgentTask(task._id);
        return res.status(202).json({ accepted: true, taskId: task._id, status: task.status });
    } catch (err) {
        return next(err);
    }
});

export default router;
