import express from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { parsePagination, validateBody } from "../middleware/validate.js";
import { STATES, assertValidTransition } from "../runtime/stateMachine.js";
import { abortLocalTaskExecution } from "../runtime/orchestrator.js";
import { createSubtasksForParent } from "../runtime/coordinator.js";
import { enqueueAgentTask } from "../queues/queueManager.js";
import { recordActivity } from "../modules/activity/activityService.js";
import { emitToUser } from "../sockets/socketServer.js";

const router = express.Router();
router.use(requireAuth);

const subtaskSpecSchema = z.object({
    key: z.string().max(60).optional(),
    title: z.string().trim().min(2).max(200),
    objective: z.string().trim().min(2).max(4000).optional(),
    description: z.string().trim().max(4000).optional(),
    agentId: z.string().min(1),
    dependsOn: z.array(z.string()).optional().default([]),
    dependsOnKeys: z.array(z.string()).optional().default([]),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
});

const createTaskSchema = z.object({
    agentId: z.string().min(1).optional(),
    botId: z.string().min(1).optional(),
    title: z.string().trim().max(200).optional(),
    objective: z.string().trim().min(2).max(4000).optional(),
    description: z.string().trim().min(2).max(4000).optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional().default("normal"),
    orchestrationMode: z.enum(["single", "multi_agent"]).optional().default("single"),
    subtasks: z.array(subtaskSpecSchema).max(8).optional().default([]),
});

const reassignSchema = z.object({
    agentId: z.string().min(1),
    reason: z.string().max(400).optional().default(""),
});

async function hydrateTasks(tasks, userId) {
    const agents = await repos.agents.find({ userId });
    const agentMap = new Map(agents.map((a) => [String(a._id), { _id: a._id, name: a.name, avatar: a.avatar, status: a.status }]));
    return tasks.map((t) => ({
        ...t,
        agent: agentMap.get(String(t.agentId)) || null,
        botId: agentMap.get(String(t.agentId)) || { _id: t.agentId, name: "Deleted Agent", avatar: "/character_1.png" },
    }));
}

router.get("/", async (req, res, next) => {
    try {
        const { page, limit, skip } = parsePagination(req.query);
        const filter = { userId: req.user.id };
        if (req.query.status && req.query.status !== "all") {
            if (req.query.status === "running") {
                filter.status = { $in: [STATES.QUEUED, STATES.PLANNING, STATES.RUNNING] };
            } else {
                filter.status = req.query.status;
            }
        }
        if (req.query.agentId) {
            filter.agentId = String(req.query.agentId);
        }
        if (req.query.parentTaskId) {
            filter.parentTaskId = String(req.query.parentTaskId);
        } else if (req.query.topLevelOnly === "true") {
            filter.parentTaskId = null;
        }

        const [tasks, total] = await Promise.all([
            repos.tasks.find(filter, { sort: { createdAt: -1 }, skip, limit }),
            repos.tasks.count(filter),
        ]);

        const hydrated = await hydrateTasks(tasks, req.user.id);
        return res.json({ tasks: hydrated, pagination: { page, limit, total } });
    } catch (err) {
        return next(err);
    }
});

router.post("/", validateBody(createTaskSchema), async (req, res, next) => {
    try {
        const { orchestrationMode, subtasks: explicitSubtasks } = req.validatedBody;
        const isMultiAgent = orchestrationMode === "multi_agent" || explicitSubtasks.length > 0;
        let targetAgentId = req.validatedBody.agentId || req.validatedBody.botId;
        const objective = (req.validatedBody.objective || req.validatedBody.description || "").trim();
        if (!objective) return res.status(400).json({ error: "Task objective or description is required." });

        // For multi-agent parent tasks, fall back to the first subtask's agent or first active user agent if lead agentId omitted
        if (!targetAgentId && isMultiAgent) {
            targetAgentId = explicitSubtasks[0]?.agentId;
            if (!targetAgentId) {
                const firstActive = await repos.agents.findOne({ userId: req.user.id, deletedAt: null, status: "active" });
                targetAgentId = firstActive?._id;
            }
        }
        if (!targetAgentId) return res.status(400).json({ error: "agentId is required." });

        const agent = await repos.agents.findOne({ _id: targetAgentId, userId: req.user.id, deletedAt: null });
        if (!agent) return res.status(404).json({ error: "Selected agent not found." });
        if (agent.status === "paused") {
            return res.status(400).json({ error: "Selected agent is paused. Activate it before assigning tasks." });
        }

        const activeCount = await repos.tasks.count({
            userId: req.user.id,
            parentTaskId: null,
            status: { $in: [STATES.QUEUED, STATES.PLANNING, STATES.RUNNING] },
        });
        if (activeCount >= env.maxConcurrentTasksPerUser) {
            return res.status(429).json({
                error: `Concurrent task limit reached (${env.maxConcurrentTasksPerUser}). Wait for an active task to finish or cancel one.`,
            });
        }

        const title = (req.validatedBody.title || objective).slice(0, 120);
        const task = await repos.tasks.create({
            userId: req.user.id,
            agentId: agent._id,
            parentTaskId: null,
            orchestrationMode: isMultiAgent ? "multi_agent" : "single",
            progress: 0,
            triggerSource: "manual",
            title,
            objective,
            description: req.validatedBody.description || objective,
            priority: req.validatedBody.priority,
            status: STATES.QUEUED,
            executionLogs: [
                {
                    type: "queued",
                    message: isMultiAgent
                        ? `Coordinated parent objective queued under lead agent ${agent.name}.`
                        : `Task queued for ${agent.name}.`,
                    timestamp: new Date().toISOString(),
                },
            ],
        });

        let createdSubtasks = [];
        if (isMultiAgent) {
            try {
                createdSubtasks = await createSubtasksForParent({
                    userId: req.user.id,
                    parentTask: task,
                    explicitSubtasks,
                });
            } catch (subErr) {
                await repos.tasks.deleteOne({ _id: task._id, userId: req.user.id });
                return res.status(400).json({ error: subErr.message });
            }
        }

        const latestTask = await repos.tasks.findById(task._id);
        emitToUser(req.user.id, "task:updated", latestTask);
        await recordActivity({
            userId: req.user.id,
            agentId: agent._id,
            taskId: task._id,
            eventType: "task.created",
            status: "pending",
            description: isMultiAgent
                ? `Created multi-agent objective "${task.title}" with ${createdSubtasks.length} subtasks`
                : `Created task "${task.title}"`,
        });

        await enqueueAgentTask(task._id);
        const [hydrated] = await hydrateTasks([latestTask], req.user.id);
        const hydratedSubtasks = createdSubtasks.length ? await hydrateTasks(createdSubtasks, req.user.id) : [];
        return res.status(201).json({ task: { ...hydrated, subtasks: hydratedSubtasks }, subtasks: hydratedSubtasks });
    } catch (err) {
        return next(err);
    }
});

router.get("/:id", async (req, res, next) => {
    try {
        const task = await repos.tasks.findOne({ _id: req.params.id, userId: req.user.id });
        if (!task) return res.status(404).json({ error: "Task not found." });

        const [hydrated] = await hydrateTasks([task], req.user.id);
        const [steps, approvals, files, rawSubtasks, parentTask] = await Promise.all([
            repos.taskSteps.find({ taskId: task._id, userId: req.user.id }, { sort: { stepNumber: 1 } }),
            repos.approvals.find({ taskId: task._id, userId: req.user.id }, { sort: { createdAt: -1 } }),
            repos.generatedFiles.find({ taskId: task._id, userId: req.user.id }, { sort: { createdAt: -1 } }),
            repos.tasks.find({ parentTaskId: task._id, userId: req.user.id }, { sort: { createdAt: 1 } }),
            task.parentTaskId ? repos.tasks.findOne({ _id: task.parentTaskId, userId: req.user.id }) : Promise.resolve(null),
        ]);

        const subtasks = rawSubtasks.length ? await hydrateTasks(rawSubtasks, req.user.id) : [];

        return res.json({
            task: { ...hydrated, steps, approvals, subtasks, parentTask },
            files,
            approvals,
            steps,
            subtasks,
            parentTask,
        });
    } catch (err) {
        return next(err);
    }
});

router.post("/:id/subtasks", validateBody(subtaskSpecSchema), async (req, res, next) => {
    try {
        const parentTask = await repos.tasks.findOne({ _id: req.params.id, userId: req.user.id });
        if (!parentTask) return res.status(404).json({ error: "Parent task not found." });

        const created = await createSubtasksForParent({
            userId: req.user.id,
            parentTask,
            explicitSubtasks: [req.validatedBody],
        });
        const [hydrated] = await hydrateTasks(created, req.user.id);
        return res.status(201).json({ subtask: hydrated });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.patch("/:id/reassign", validateBody(reassignSchema), async (req, res, next) => {
    try {
        const task = await repos.tasks.findOne({ _id: req.params.id, userId: req.user.id });
        if (!task) return res.status(404).json({ error: "Task not found." });

        const newAgent = await repos.agents.findOne({
            _id: req.validatedBody.agentId,
            userId: req.user.id,
            deletedAt: null,
        });
        if (!newAgent) return res.status(404).json({ error: "Target agent not found." });
        if (newAgent.status === "paused") {
            return res.status(400).json({ error: "Target agent is paused. Activate it first." });
        }

        const previousAgentId = task.agentId;
        const entry = {
            fromAgentId: previousAgentId,
            toAgentId: newAgent._id,
            reason: req.validatedBody.reason || "Reassigned by user",
            timestamp: new Date().toISOString(),
        };

        const updated = await repos.tasks.updateOne(
            { _id: task._id, userId: req.user.id },
            {
                $set: { agentId: newAgent._id },
                $push: {
                    reassignmentHistory: entry,
                    executionLogs: {
                        type: "reassigned",
                        message: `Task reassigned to ${newAgent.name}.`,
                        timestamp: entry.timestamp,
                    },
                },
            }
        );

        emitToUser(req.user.id, "task:updated", updated);
        await recordActivity({
            userId: req.user.id,
            agentId: newAgent._id,
            parentTaskId: task.parentTaskId || null,
            taskId: task._id,
            eventType: "task.reassigned",
            status: "info",
            description: `Reassigned "${task.title}" to ${newAgent.name}`,
            metadata: entry,
        });

        const [hydrated] = await hydrateTasks([updated], req.user.id);
        return res.json({ task: hydrated });
    } catch (err) {
        return next(err);
    }
});

router.post("/:id/cancel", async (req, res, next) => {
    try {
        const task = await repos.tasks.findOne({ _id: req.params.id, userId: req.user.id });
        if (!task) return res.status(404).json({ error: "Task not found." });

        assertValidTransition(task.status, STATES.CANCELLED);
        abortLocalTaskExecution(task._id, "cancelled_by_user");

        const updated = await repos.tasks.updateOne(
            { _id: task._id, userId: req.user.id },
            {
                $set: { status: STATES.CANCELLED, error: "Cancelled by user.", completedAt: new Date().toISOString(), pendingApprovalId: null },
                $push: { executionLogs: { type: "cancelled", message: "Task cancelled by user.", timestamp: new Date().toISOString() } },
            }
        );

        // Cancel pending child subtasks if cancelling a parent objective
        if (task.orchestrationMode === "multi_agent") {
            await repos.tasks.updateMany(
                { parentTaskId: task._id, userId: req.user.id, status: { $in: [STATES.QUEUED, STATES.PLANNING, STATES.RUNNING] } },
                { $set: { status: STATES.CANCELLED, error: "Parent task cancelled.", completedAt: new Date().toISOString() } }
            );
        }

        emitToUser(req.user.id, "task:updated", updated);
        await recordActivity({
            userId: req.user.id,
            agentId: task.agentId,
            parentTaskId: task.parentTaskId || null,
            taskId: task._id,
            eventType: "task.cancelled",
            status: "warning",
            severity: "warning",
            description: `Cancelled task "${task.title}"`,
        });
        return res.json({ task: updated });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.post("/:id/pause", async (req, res, next) => {
    try {
        const task = await repos.tasks.findOne({ _id: req.params.id, userId: req.user.id });
        if (!task) return res.status(404).json({ error: "Task not found." });

        assertValidTransition(task.status, STATES.PAUSED);
        const updated = await repos.tasks.updateOne(
            { _id: task._id, userId: req.user.id },
            {
                $set: { status: STATES.PAUSED },
                $push: { executionLogs: { type: "paused", message: "Task paused by user.", timestamp: new Date().toISOString() } },
            }
        );
        emitToUser(req.user.id, "task:updated", updated);
        await recordActivity({
            userId: req.user.id,
            agentId: task.agentId,
            parentTaskId: task.parentTaskId || null,
            taskId: task._id,
            eventType: "task.paused",
            status: "info",
            description: `Paused task "${task.title}"`,
        });
        return res.json({ task: updated });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.post("/:id/resume", async (req, res, next) => {
    try {
        const task = await repos.tasks.findOne({ _id: req.params.id, userId: req.user.id });
        if (!task) return res.status(404).json({ error: "Task not found." });

        assertValidTransition(task.status, STATES.QUEUED);
        const updated = await repos.tasks.updateOne(
            { _id: task._id, userId: req.user.id },
            {
                $set: { status: STATES.QUEUED, error: "" },
                $push: { executionLogs: { type: "resumed", message: "Task resumed from checkpoint.", timestamp: new Date().toISOString() } },
            }
        );
        emitToUser(req.user.id, "task:updated", updated);
        await enqueueAgentTask(task._id);
        return res.json({ task: updated });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.post("/:id/retry", async (req, res, next) => {
    try {
        const task = await repos.tasks.findOne({ _id: req.params.id, userId: req.user.id });
        if (!task) return res.status(404).json({ error: "Task not found." });

        assertValidTransition(task.status, STATES.QUEUED);
        const updated = await repos.tasks.updateOne(
            { _id: task._id, userId: req.user.id },
            {
                $set: {
                    status: STATES.QUEUED,
                    error: "",
                    finalResult: "",
                    searchTelemetry: null,
                    pendingApprovalId: null,
                    completedAt: null,
                },
                $inc: { retryCount: 1 },
                $push: { executionLogs: { type: "retry", message: "Task manually retried by user.", timestamp: new Date().toISOString() } },
            }
        );
        emitToUser(req.user.id, "task:updated", updated);
        await enqueueAgentTask(task._id);
        return res.json({ task: updated });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.delete("/:id", async (req, res, next) => {
    try {
        const task = await repos.tasks.findOne({ _id: req.params.id, userId: req.user.id });
        if (!task) return res.status(404).json({ error: "Task not found." });
        abortLocalTaskExecution(task._id, "cancelled_by_user");
        await repos.taskSteps.deleteMany({ taskId: task._id, userId: req.user.id });
        await repos.approvals.deleteMany({ taskId: task._id, userId: req.user.id });
        await repos.tasks.deleteMany({ parentTaskId: task._id, userId: req.user.id });
        await repos.tasks.deleteOne({ _id: task._id, userId: req.user.id });
        return res.json({ success: true });
    } catch (err) {
        return next(err);
    }
});

export default router;
