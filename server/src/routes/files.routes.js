import express from "express";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { deleteUserFile, getUserFileForDownload } from "../modules/files/fileService.js";

const router = express.Router();
router.use(requireAuth);

router.get("/", async (req, res, next) => {
    try {
        const filter = { userId: req.user.id };
        if (req.query.format && req.query.format !== "all") {
            filter.format = String(req.query.format).toLowerCase();
        }
        const files = await repos.generatedFiles.find(filter, { sort: { createdAt: -1 }, limit: 100 });
        const tasks = await repos.tasks.find({ userId: req.user.id });
        const taskMap = new Map(tasks.map((t) => [String(t._id), { _id: t._id, title: t.title }]));

        const hydrated = files.map((f) => ({
            ...f,
            taskId: f.taskId ? taskMap.get(String(f.taskId)) || null : null,
            downloadUrl: `/api/v1/files/${f._id}/download`,
        }));
        return res.json({ files: hydrated });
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
