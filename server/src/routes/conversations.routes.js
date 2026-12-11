import express from "express";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { executeChatTurn } from "../runtime/orchestrator.js";
import { STATES } from "../runtime/stateMachine.js";
import { enqueueAgentTask } from "../queues/queueManager.js";

const router = express.Router();
router.use(requireAuth);

const sendMessageSchema = z.object({
    content: z.string().trim().min(1, "Message cannot be empty").max(8000),
});

const createTaskFromChatSchema = z.object({
    objective: z.string().trim().min(2).max(4000),
    title: z.string().trim().max(200).optional(),
});

async function getOrCreateConversation(userId, agentId) {
    let conv = await repos.conversations.findOne(
        { userId: String(userId), agentId: String(agentId) },
        { sort: { updatedAt: -1 } }
    );
    if (!conv) {
        conv = await repos.conversations.create({
            userId: String(userId),
            agentId: String(agentId),
            title: "Direct Conversation",
        });
    }
    return conv;
}

router.get("/", async (req, res, next) => {
    try {
        const conversations = await repos.conversations.find(
            { userId: req.user.id },
            { sort: { updatedAt: -1 }, limit: 50 }
        );
        return res.json({ conversations });
    } catch (err) {
        return next(err);
    }
});

router.get("/agent/:agentId", async (req, res, next) => {
    try {
        const agent = await repos.agents.findOne({ _id: req.params.agentId, userId: req.user.id, deletedAt: null });
        if (!agent) return res.status(404).json({ error: "Agent not found." });

        const conversation = await getOrCreateConversation(req.user.id, agent._id);
        const messages = await repos.messages.find(
            { conversationId: conversation._id, userId: req.user.id },
            { sort: { createdAt: 1 }, limit: 100 }
        );

        const pendingApprovals = await repos.approvals.find(
            { userId: req.user.id, agentId: agent._id, status: "pending" },
            { sort: { createdAt: -1 } }
        );

        return res.json({ agent, bot: agent, conversation, messages, pendingApprovals });
    } catch (err) {
        return next(err);
    }
});

router.post("/agent/:agentId/messages", validateBody(sendMessageSchema), async (req, res, next) => {
    try {
        const agent = await repos.agents.findOne({ _id: req.params.agentId, userId: req.user.id, deletedAt: null });
        if (!agent) return res.status(404).json({ error: "Agent not found." });
        if (agent.status === "paused") {
            return res.status(400).json({ error: "This agent is currently paused. Resume it to continue chatting." });
        }

        const conversation = await getOrCreateConversation(req.user.id, agent._id);
        const result = await executeChatTurn({
            user: req.userRecord,
            agent,
            conversation,
            userText: req.validatedBody.content,
        });

        return res.status(201).json({
            conversationId: conversation._id,
            ...result,
        });
    } catch (err) {
        return next(err);
    }
});

router.post("/agent/:agentId/escalate-task", validateBody(createTaskFromChatSchema), async (req, res, next) => {
    try {
        const agent = await repos.agents.findOne({ _id: req.params.agentId, userId: req.user.id, deletedAt: null });
        if (!agent) return res.status(404).json({ error: "Agent not found." });

        const conversation = await getOrCreateConversation(req.user.id, agent._id);
        const objective = req.validatedBody.objective;
        const title = req.validatedBody.title || objective.slice(0, 80);

        const task = await repos.tasks.create({
            userId: req.user.id,
            agentId: agent._id,
            conversationId: conversation._id,
            triggerSource: "chat",
            title,
            objective,
            description: objective,
            status: STATES.QUEUED,
            priority: "normal",
            executionLogs: [
                { type: "queued", message: "Escalated from conversation to background worker.", timestamp: new Date().toISOString() },
            ],
        });

        await enqueueAgentTask(task._id);
        return res.status(201).json({ task });
    } catch (err) {
        return next(err);
    }
});

router.delete("/agent/:agentId/messages", async (req, res, next) => {
    try {
        const conversation = await repos.conversations.findOne({ userId: req.user.id, agentId: req.params.agentId });
        if (conversation) {
            await repos.messages.deleteMany({ conversationId: conversation._id, userId: req.user.id });
        }
        return res.json({ success: true });
    } catch (err) {
        return next(err);
    }
});

export default router;
