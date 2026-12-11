import express from "express";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { recordActivity } from "../modules/activity/activityService.js";
import { toolRegistry } from "../tools/registry.js";
import { getProviderCatalog } from "../ai/modelRouter.js";

const router = express.Router();
router.use(requireAuth);

const agentPayloadSchema = z.object({
    name: z.string().trim().min(1, "Agent name is required").max(120),
    description: z.string().max(1000).optional().default(""),
    avatar: z.string().max(200).optional().default("/character_1.png"),
    instructions: z.string().max(8000).optional().default(""),
    templateId: z.string().max(80).optional().default(""),
    modelConfig: z
        .object({
            provider: z.enum(["auto", "gemini", "groq", "openai", "anthropic"]).optional().default("auto"),
            model: z.string().max(100).optional().default("gemini-4-hydrogen"),
            imageProvider: z.enum(["auto", "openai_images", "gemini_images", "stability"]).optional().default("auto"),
            imageModel: z.string().max(100).optional().default("gpt-image-1"),
            maxSteps: z.number().int().min(1).max(20).optional().default(10),
        })
        .optional()
        .default({ provider: "auto", model: "gemini-4-hydrogen", imageProvider: "auto", imageModel: "gpt-image-1", maxSteps: 10 }),
    enabledTools: z
        .object({
            webSearch: z.boolean().optional().default(true),
            browserAutomation: z.boolean().optional().default(false),
            apiRequests: z.boolean().optional().default(false),
            reportGeneration: z.boolean().optional().default(true),
            imageGeneration: z.boolean().optional().default(false),
            memoryTools: z.boolean().optional().default(true),
            integrations: z.boolean().optional().default(false),
        })
        .optional()
        .default({
            webSearch: true,
            browserAutomation: false,
            apiRequests: false,
            reportGeneration: true,
            imageGeneration: false,
            memoryTools: true,
            integrations: false,
        }),
    permissions: z.record(z.string(), z.enum(["ALLOW", "APPROVAL_REQUIRED", "DENY"])).optional().default({}),
    memoryConfig: z
        .object({
            enabled: z.boolean().optional().default(true),
            autoExtract: z.boolean().optional().default(true),
            maxContextMemories: z.number().int().min(0).max(25).optional().default(8),
        })
        .optional()
        .default({ enabled: true, autoExtract: true, maxContextMemories: 8 }),
    status: z.enum(["active", "paused"]).optional().default("active"),
});

router.get("/meta", async (_req, res) => {
    const tools = toolRegistry.listAll().map((t) => ({
        name: t.name,
        category: t.category,
        description: t.description,
        defaultPermission: t.defaultPermission,
    }));
    return res.json({ tools, providers: getProviderCatalog() });
});

router.get("/", async (req, res, next) => {
    try {
        const filter = { userId: req.user.id, deletedAt: null };
        if (req.query.status && ["active", "paused"].includes(req.query.status)) {
            filter.status = req.query.status;
        }
        const agents = await repos.agents.find(filter, { sort: { createdAt: -1 } });
        return res.json({ agents, bots: agents });
    } catch (err) {
        return next(err);
    }
});

router.post("/", validateBody(agentPayloadSchema), async (req, res, next) => {
    try {
        const agent = await repos.agents.create({
            ...req.validatedBody,
            userId: req.user.id,
            deletedAt: null,
        });
        await recordActivity({
            userId: req.user.id,
            agentId: agent._id,
            eventType: "agent.created",
            severity: "success",
            description: `Created agent "${agent.name}"`,
        });
        return res.status(201).json({ agent, bot: agent });
    } catch (err) {
        return next(err);
    }
});

router.get("/:id", async (req, res, next) => {
    try {
        const agent = await repos.agents.findOne({ _id: req.params.id, userId: req.user.id, deletedAt: null });
        if (!agent) return res.status(404).json({ error: "Agent not found." });
        return res.json({ agent, bot: agent });
    } catch (err) {
        return next(err);
    }
});

router.get("/:id/activity", async (req, res, next) => {
    try {
        const agent = await repos.agents.findOne({ _id: req.params.id, userId: req.user.id, deletedAt: null });
        if (!agent) return res.status(404).json({ error: "Agent not found." });
        const events = await repos.activityEvents.find(
            { userId: req.user.id, agentId: agent._id },
            { sort: { createdAt: -1 }, limit: 60 }
        );
        const tasks = await repos.tasks.find(
            { userId: req.user.id, agentId: agent._id },
            { sort: { createdAt: -1 }, limit: 25 }
        );
        return res.json({ agent, events, tasks });
    } catch (err) {
        return next(err);
    }
});

router.patch("/:id", validateBody(agentPayloadSchema.partial()), async (req, res, next) => {
    try {
        const existing = await repos.agents.findOne({ _id: req.params.id, userId: req.user.id, deletedAt: null });
        if (!existing) return res.status(404).json({ error: "Agent not found." });

        const updated = await repos.agents.updateOne(
            { _id: req.params.id, userId: req.user.id },
            { $set: req.validatedBody }
        );
        await recordActivity({
            userId: req.user.id,
            agentId: updated._id,
            eventType: "agent.updated",
            description: `Updated configuration for "${updated.name}"`,
        });
        return res.json({ agent: updated, bot: updated });
    } catch (err) {
        return next(err);
    }
});

router.post("/:id/toggle", async (req, res, next) => {
    try {
        const existing = await repos.agents.findOne({ _id: req.params.id, userId: req.user.id, deletedAt: null });
        if (!existing) return res.status(404).json({ error: "Agent not found." });
        const nextStatus = existing.status === "paused" ? "active" : "paused";
        const updated = await repos.agents.updateOne(
            { _id: existing._id, userId: req.user.id },
            { $set: { status: nextStatus } }
        );
        await recordActivity({
            userId: req.user.id,
            agentId: updated._id,
            eventType: "agent.status_changed",
            description: `Agent "${updated.name}" is now ${nextStatus}`,
        });
        return res.json({ agent: updated, bot: updated });
    } catch (err) {
        return next(err);
    }
});

router.delete("/:id", async (req, res, next) => {
    try {
        const existing = await repos.agents.findOne({ _id: req.params.id, userId: req.user.id, deletedAt: null });
        if (!existing) return res.status(404).json({ error: "Agent not found." });
        await repos.agents.updateOne(
            { _id: existing._id, userId: req.user.id },
            { $set: { deletedAt: new Date().toISOString(), status: "paused" } }
        );
        await recordActivity({
            userId: req.user.id,
            agentId: existing._id,
            eventType: "agent.deleted",
            severity: "warning",
            description: `Deleted agent "${existing.name}"`,
        });
        return res.json({ success: true });
    } catch (err) {
        return next(err);
    }
});

export default router;
