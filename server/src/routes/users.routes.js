import express from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth, sanitizeUser } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { getProviderCatalog } from "../ai/modelRouter.js";
import { DEFAULT_TOOL_POLICIES } from "../tools/permissions.js";

const router = express.Router();
router.use(requireAuth);

const profileSchema = z.object({
    name: z.string().trim().min(2).max(100),
});

const preferencesSchema = z.object({
    defaultProvider: z.enum(["auto", "gemini", "groq", "openai", "anthropic"]).optional(),
    defaultModel: z.string().min(1).max(100).optional(),
    timezone: z.string().min(1).max(80).optional(),
    autoExtractMemory: z.boolean().optional(),
    minMemoryImportance: z.number().min(0).max(1).optional(),
    notifyOnCompletion: z.boolean().optional(),
    notifyOnApproval: z.boolean().optional(),
    notifyOnFailure: z.boolean().optional(),
    defaultToolPolicies: z.record(z.string(), z.enum(["ALLOW", "APPROVAL_REQUIRED", "DENY"])).optional(),
});

const changePasswordSchema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
});

router.get("/profile", async (req, res) => {
    return res.json({
        user: req.user,
        providers: getProviderCatalog(),
        defaultToolPolicies: DEFAULT_TOOL_POLICIES,
    });
});

router.patch("/profile", validateBody(profileSchema), async (req, res, next) => {
    try {
        const updated = await repos.users.updateOne(
            { _id: req.user.id },
            { $set: { name: req.validatedBody.name } }
        );
        return res.json({ user: sanitizeUser(updated) });
    } catch (err) {
        return next(err);
    }
});

router.patch("/preferences", validateBody(preferencesSchema), async (req, res, next) => {
    try {
        const currentPrefs = req.user.preferences || {};
        const merged = { ...currentPrefs, ...req.validatedBody };
        const updated = await repos.users.updateOne(
            { _id: req.user.id },
            { $set: { preferences: merged } }
        );
        return res.json({ user: sanitizeUser(updated) });
    } catch (err) {
        return next(err);
    }
});

router.post("/change-password", validateBody(changePasswordSchema), async (req, res, next) => {
    try {
        const { currentPassword, newPassword } = req.validatedBody;
        const ok = await bcrypt.compare(currentPassword, req.userRecord.passwordHash);
        if (!ok) {
            return res.status(400).json({ error: "Current password is incorrect." });
        }
        const passwordHash = await bcrypt.hash(newPassword, 10);
        const nextVersion = (req.userRecord.authMeta?.tokenVersion || 0) + 1;
        await repos.users.updateOne(
            { _id: req.user.id },
            { $set: { passwordHash, "authMeta.tokenVersion": nextVersion } }
        );
        return res.json({ success: true, message: "Password updated. Please sign in again on other devices." });
    } catch (err) {
        return next(err);
    }
});

export default router;
