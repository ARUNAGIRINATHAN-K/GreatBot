import express from "express";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { createOrDeduplicateMemory, normalizeMemoryHash, retrieveRelevantMemories } from "../modules/memory/memoryService.js";
import { recordActivity } from "../modules/activity/activityService.js";

const router = express.Router();
router.use(requireAuth);

const createMemorySchema = z.object({
    category: z.enum(["working", "episodic", "semantic", "procedural"]).default("semantic"),
    content: z.string().trim().min(3, "Memory content must be at least 3 characters").max(4000),
    agentId: z.string().nullable().optional(),
    importance: z.number().min(0).max(1).optional().default(0.7),
    confidence: z.number().min(0).max(1).optional().default(0.9),
    relatedEntities: z.array(z.string().max(60)).max(20).optional().default([]),
});

const updateMemorySchema = z.object({
    category: z.enum(["working", "episodic", "semantic", "procedural"]).optional(),
    content: z.string().trim().min(3).max(4000).optional(),
    importance: z.number().min(0).max(1).optional(),
    confidence: z.number().min(0).max(1).optional(),
    relatedEntities: z.array(z.string().max(60)).max(20).optional(),
});

router.get("/", async (req, res, next) => {
    try {
        const q = String(req.query.q || "").trim();
        const category = String(req.query.category || "all");
        const agentId = req.query.agentId ? String(req.query.agentId) : null;

        if (q) {
            const memories = await retrieveRelevantMemories({
                userId: req.user.id,
                agentId,
                query: q,
                category,
                limit: 50,
            });
            return res.json({ memories });
        }

        const filter = { userId: req.user.id };
        if (category !== "all") filter.category = category;
        if (agentId) filter.agentId = agentId;

        const memories = await repos.memories.find(filter, { sort: { updatedAt: -1 }, limit: 100 });
        return res.json({ memories });
    } catch (err) {
        return next(err);
    }
});

router.get("/search", async (req, res, next) => {
    try {
        const q = String(req.query.q || "").trim();
        const category = String(req.query.category || "all");
        const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
        const memories = await retrieveRelevantMemories({ userId: req.user.id, query: q, category, limit });
        return res.json({ memories });
    } catch (err) {
        return next(err);
    }
});

router.post("/", validateBody(createMemorySchema), async (req, res, next) => {
    try {
        let verifiedAgentId = null;
        if (req.validatedBody.agentId) {
            const ownedAgent = await repos.agents.findOne({ _id: req.validatedBody.agentId, userId: req.user.id });
            if (!ownedAgent) return res.status(404).json({ error: "Selected agent not found." });
            verifiedAgentId = ownedAgent._id;
        }
        const memory = await createOrDeduplicateMemory({
            userId: req.user.id,
            ...req.validatedBody,
            agentId: verifiedAgentId,
            source: "manual",
        });
        await recordActivity({
            userId: req.user.id,
            agentId: memory.agentId,
            eventType: "memory.created",
            description: `Saved ${memory.category} memory`,
        });
        return res.status(201).json({ memory });
    } catch (err) {
        return next(err);
    }
});

router.patch("/:id", validateBody(updateMemorySchema), async (req, res, next) => {
    try {
        const existing = await repos.memories.findOne({ _id: req.params.id, userId: req.user.id });
        if (!existing) return res.status(404).json({ error: "Memory not found." });

        const updates = { ...req.validatedBody };
        if (updates.content) {
            updates.normalizedHash = normalizeMemoryHash(updates.content);
        }

        const memory = await repos.memories.updateOne(
            { _id: req.params.id, userId: req.user.id },
            { $set: updates }
        );
        return res.json({ memory });
    } catch (err) {
        return next(err);
    }
});

router.delete("/:id", async (req, res, next) => {
    try {
        const result = await repos.memories.deleteOne({ _id: req.params.id, userId: req.user.id });
        if (!result.deletedCount) return res.status(404).json({ error: "Memory not found." });
        return res.json({ success: true });
    } catch (err) {
        return next(err);
    }
});

export default router;
