import express from "express";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { getFullModelRegistry } from "../ai/modelRegistry.js";

const router = express.Router();
router.use(requireAuth);

const defaultsSchema = z.object({
    defaultProvider: z.enum(["auto", "gemini", "groq", "openai", "anthropic"]).optional(),
    defaultModel: z.string().trim().min(1).max(120).optional(),
    defaultImageProvider: z.enum(["auto", "openai_images", "gemini_images", "stability"]).optional(),
    defaultImageModel: z.string().trim().min(1).max(120).optional(),
});

router.get("/", async (req, res, next) => {
    try {
        const registry = getFullModelRegistry();
        const usageRecords = await repos.modelProviders.find(
            { userId: req.user.id },
            { sort: { lastUsedAt: -1 } }
        );
        const user = await repos.users.findById(req.user.id);

        return res.json({
            ...registry,
            defaults: {
                defaultProvider: user?.preferences?.defaultProvider || "auto",
                defaultModel: user?.preferences?.defaultModel || "gemini-4-hydrogen",
                defaultImageProvider: user?.preferences?.defaultImageProvider || "auto",
                defaultImageModel: user?.preferences?.defaultImageModel || "gpt-image-1",
            },
            usage: usageRecords,
        });
    } catch (err) {
        return next(err);
    }
});

router.patch("/defaults", validateBody(defaultsSchema), async (req, res, next) => {
    try {
        const user = await repos.users.findById(req.user.id);
        if (!user) return res.status(404).json({ error: "User not found." });

        const nextPrefs = {
            ...(user.preferences || {}),
            ...req.validatedBody,
        };
        await repos.users.updateOne({ _id: req.user.id }, { $set: { preferences: nextPrefs } });

        return res.json({
            defaults: {
                defaultProvider: nextPrefs.defaultProvider || "auto",
                defaultModel: nextPrefs.defaultModel || "gemini-4-hydrogen",
                defaultImageProvider: nextPrefs.defaultImageProvider || "auto",
                defaultImageModel: nextPrefs.defaultImageModel || "gpt-image-1",
            },
        });
    } catch (err) {
        return next(err);
    }
});

export default router;
