import express from "express";
import multer from "multer";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import {
    deleteUserFile,
    generateAndSaveImage,
    getUserFileForDownload,
    getUserFilePreview,
    updateUserFile,
    validateAndSaveUploadedFile,
} from "../modules/files/fileService.js";
import { recordActivity } from "../modules/activity/activityService.js";
import { emitToUser } from "../sockets/socketServer.js";

const router = express.Router();
router.use(requireAuth);

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

const updateFileSchema = z.object({
    originalName: z.string().trim().min(1).max(160).optional(),
    folder: z.string().trim().max(80).optional(),
    tags: z.array(z.string().trim().max(40)).max(12).optional(),
    category: z.enum(["upload", "report", "image", "document", "other"]).optional(),
});

const generateImageSchema = z.object({
    prompt: z.string().trim().min(3).max(2000),
    provider: z.enum(["auto", "openai_images", "gemini_images", "stability"]).optional().default("auto"),
    model: z.string().trim().max(100).optional().default(""),
    size: z.string().trim().max(30).optional().default("1024x1024"),
    aspectRatio: z.string().trim().max(16).optional().default("1:1"),
    filename: z.string().trim().max(120).optional().default(""),
    folder: z.string().trim().max(80).optional().default("images"),
    agentId: z.string().optional().nullable(),
    taskId: z.string().optional().nullable(),
});

router.get("/", async (req, res, next) => {
    try {
        const filter = { userId: req.user.id };
        if (req.query.format && req.query.format !== "all") {
            filter.format = String(req.query.format).toLowerCase();
        }
        if (req.query.category && req.query.category !== "all") {
            filter.category = String(req.query.category);
        }
        if (req.query.folder && req.query.folder !== "all") {
            filter.folder = String(req.query.folder);
        }

        let files = await repos.generatedFiles.find(filter, { sort: { createdAt: -1 }, limit: 150 });
        if (req.query.q) {
            const q = String(req.query.q).toLowerCase();
            files = files.filter(
                (f) =>
                    String(f.originalName || "").toLowerCase().includes(q) ||
                    String(f.folder || "").toLowerCase().includes(q) ||
                    String(f.prompt || "").toLowerCase().includes(q) ||
                    (f.tags || []).some((t) => String(t).toLowerCase().includes(q))
            );
        }

        const tasks = await repos.tasks.find({ userId: req.user.id });
        const taskMap = new Map(tasks.map((t) => [String(t._id), { _id: t._id, title: t.title }]));
        const agents = await repos.agents.find({ userId: req.user.id });
        const agentMap = new Map(agents.map((a) => [String(a._id), { _id: a._id, name: a.name }]));

        const hydrated = files.map((f) => ({
            ...f,
            taskId: f.taskId ? taskMap.get(String(f.taskId)) || null : null,
            agent: f.agentId ? agentMap.get(String(f.agentId)) || null : null,
            downloadUrl: `/api/v1/files/${f._id}/download`,
            previewUrl: `/api/v1/files/${f._id}/preview`,
        }));
        return res.json({ files: hydrated });
    } catch (err) {
        return next(err);
    }
});

router.post("/upload", upload.single("file"), async (req, res, next) => {
    try {
        let buffer = req.file?.buffer;
        let originalName = req.file?.originalname;
        const folder = req.body?.folder || "uploads";
        const tags = typeof req.body?.tags === "string"
            ? req.body.tags.split(",").map((s) => s.trim()).filter(Boolean)
            : Array.isArray(req.body?.tags)
            ? req.body.tags
            : [];

        // Also support JSON base64 upload for programmatic clients
        if (!buffer && req.body?.base64Content && req.body?.filename) {
            buffer = Buffer.from(String(req.body.base64Content), "base64");
            originalName = String(req.body.filename);
        }

        if (!buffer || !originalName) {
            return res.status(400).json({ error: "A file upload is required." });
        }

        const saved = await validateAndSaveUploadedFile({
            userId: req.user.id,
            originalName,
            buffer,
            folder,
            tags,
        });

        await recordActivity({
            userId: req.user.id,
            eventType: "file.uploaded",
            status: "completed",
            severity: "success",
            description: `Uploaded file "${saved.originalName}" (${saved.size} bytes)`,
            metadata: { fileId: saved._id, format: saved.format },
        });
        emitToUser(req.user.id, "file:created", saved);

        return res.status(201).json({
            file: {
                ...saved,
                downloadUrl: `/api/v1/files/${saved._id}/download`,
                previewUrl: `/api/v1/files/${saved._id}/preview`,
            },
        });
    } catch (err) {
        return res.status(400).json({ error: err.message || "File upload failed." });
    }
});

router.post("/generate-image", validateBody(generateImageSchema), async (req, res, next) => {
    try {
        const user = await repos.users.findById(req.user.id);
        const provider =
            req.validatedBody.provider === "auto"
                ? user?.preferences?.defaultImageProvider || "auto"
                : req.validatedBody.provider;
        const model =
            req.validatedBody.model ||
            (req.validatedBody.provider === "auto" ? user?.preferences?.defaultImageModel || "" : "");

        let verifiedAgentId = null;
        if (req.validatedBody.agentId) {
            const ownedAgent = await repos.agents.findOne({ _id: req.validatedBody.agentId, userId: req.user.id });
            if (!ownedAgent) return res.status(404).json({ error: "Selected agent not found." });
            verifiedAgentId = ownedAgent._id;
        }
        let verifiedTaskId = null;
        if (req.validatedBody.taskId) {
            const ownedTask = await repos.tasks.findOne({ _id: req.validatedBody.taskId, userId: req.user.id });
            if (!ownedTask) return res.status(404).json({ error: "Selected task not found." });
            verifiedTaskId = ownedTask._id;
        }

        const saved = await generateAndSaveImage({
            userId: req.user.id,
            agentId: verifiedAgentId,
            taskId: verifiedTaskId,
            prompt: req.validatedBody.prompt,
            provider,
            model,
            size: req.validatedBody.size,
            aspectRatio: req.validatedBody.aspectRatio,
            filename: req.validatedBody.filename,
            folder: req.validatedBody.folder,
        });

        await recordActivity({
            userId: req.user.id,
            agentId: saved.agentId,
            taskId: saved.taskId,
            eventType: "image.generated",
            status: "completed",
            severity: "success",
            description: `Generated image "${saved.originalName}" via ${saved.provider}/${saved.model}`,
            metadata: { fileId: saved._id, provider: saved.provider, model: saved.model },
        });
        emitToUser(req.user.id, "file:created", saved);

        return res.status(201).json({
            file: {
                ...saved,
                downloadUrl: `/api/v1/files/${saved._id}/download`,
                previewUrl: `/api/v1/files/${saved._id}/preview`,
            },
        });
    } catch (err) {
        return res.status(400).json({ error: err.message || "Image generation failed." });
    }
});

router.get("/:id/preview", async (req, res, next) => {
    try {
        const preview = await getUserFilePreview(req.user.id, req.params.id);
        if (!preview) return res.status(404).json({ error: "File not found." });
        return res.json(preview);
    } catch (err) {
        return next(err);
    }
});

router.patch("/:id", validateBody(updateFileSchema), async (req, res, next) => {
    try {
        const updated = await updateUserFile(req.user.id, req.params.id, req.validatedBody);
        if (!updated) return res.status(404).json({ error: "File not found." });
        return res.json({ file: updated });
    } catch (err) {
        return next(err);
    }
});

router.get("/:id/download", async (req, res, next) => {
    try {
        const fileData = await getUserFileForDownload(req.user.id, req.params.id);
        if (!fileData) return res.status(404).json({ error: "File not found." });

        res.setHeader("Content-Type", fileData.contentType);
        res.setHeader("Content-Disposition", fileData.disposition);
        res.setHeader("X-Content-Type-Options", "nosniff");
        return res.send(fileData.buffer);
    } catch (err) {
        return next(err);
    }
});

router.delete("/:id", async (req, res, next) => {
    try {
        const ok = await deleteUserFile(req.user.id, req.params.id);
        if (!ok) return res.status(404).json({ error: "File not found." });
        return res.json({ success: true });
    } catch (err) {
        return next(err);
    }
});

export default router;
