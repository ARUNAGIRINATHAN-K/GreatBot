import express from "express";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { createStructuredReport, deleteStructuredReport } from "../modules/reports/reportService.js";

const router = express.Router();
router.use(requireAuth);

const createReportSchema = z.object({
    title: z.string().trim().min(2).max(200),
    format: z.enum(["md", "pdf", "docx", "csv", "json", "html"]).optional().default("md"),
    folder: z.string().trim().max(80).optional().default("research"),
    tags: z.array(z.string().trim().max(40)).max(12).optional().default([]),
    agentId: z.string().optional().nullable(),
    taskId: z.string().optional().nullable(),
    executiveSummary: z.string().max(10000).optional().default(""),
    sections: z
        .array(
            z.object({
                heading: z.string().max(200),
                content: z.string().max(50000),
            })
        )
        .optional()
        .default([]),
    tables: z
        .array(
            z.object({
                title: z.string().max(200).optional(),
                headers: z.array(z.string().max(120)),
                rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))),
            })
        )
        .optional()
        .default([]),
    findings: z.array(z.string().max(2000)).optional().default([]),
    references: z
        .array(
            z.union([
                z.string().max(500),
                z.object({
                    title: z.string().max(240).optional(),
                    url: z.string().max(1000).optional(),
                }),
            ])
        )
        .optional()
        .default([]),
    conclusions: z.string().max(10000).optional().default(""),
    rawContent: z.string().max(100000).optional().default(""),
});

const updateReportSchema = z.object({
    title: z.string().trim().min(2).max(200).optional(),
    folder: z.string().trim().max(80).optional(),
    tags: z.array(z.string().trim().max(40)).max(12).optional(),
});

router.get("/", async (req, res, next) => {
    try {
        const filter = { userId: req.user.id };
        if (req.query.format && req.query.format !== "all") {
            filter.format = String(req.query.format).toLowerCase();
        }
        if (req.query.folder && req.query.folder !== "all") {
            filter.folder = String(req.query.folder);
        }
        if (req.query.agentId) {
            filter.agentId = String(req.query.agentId);
        }

        let reports = await repos.reports.find(filter, { sort: { createdAt: -1 }, limit: 100 });
        if (req.query.q) {
            const q = String(req.query.q).toLowerCase();
            reports = reports.filter(
                (r) =>
                    String(r.title || "").toLowerCase().includes(q) ||
                    String(r.executiveSummary || "").toLowerCase().includes(q) ||
                    (r.tags || []).some((t) => String(t).toLowerCase().includes(q))
            );
        }

        const files = await repos.generatedFiles.find({ userId: req.user.id });
        const fileMap = new Map(files.map((f) => [String(f._id), f]));
        const agents = await repos.agents.find({ userId: req.user.id });
        const agentMap = new Map(agents.map((a) => [String(a._id), { _id: a._id, name: a.name, avatar: a.avatar }]));

        const hydrated = reports.map((r) => {
            const linkedFile = r.fileId ? fileMap.get(String(r.fileId)) : null;
            return {
                ...r,
                agent: r.agentId ? agentMap.get(String(r.agentId)) || null : null,
                file: linkedFile
                    ? {
                          _id: linkedFile._id,
                          originalName: linkedFile.originalName,
                          size: linkedFile.size,
                          format: linkedFile.format,
                          downloadUrl: `/api/v1/files/${linkedFile._id}/download`,
                      }
                    : null,
            };
        });

        return res.json({ reports: hydrated });
    } catch (err) {
        return next(err);
    }
});

router.post("/", validateBody(createReportSchema), async (req, res, next) => {
    try {
        let agentName = "";
        let verifiedAgentId = null;
        if (req.validatedBody.agentId) {
            const agent = await repos.agents.findOne({ _id: req.validatedBody.agentId, userId: req.user.id });
            if (!agent) return res.status(404).json({ error: "Selected agent not found." });
            agentName = agent.name;
            verifiedAgentId = agent._id;
        }
        let verifiedTaskId = null;
        if (req.validatedBody.taskId) {
            const task = await repos.tasks.findOne({ _id: req.validatedBody.taskId, userId: req.user.id });
            if (!task) return res.status(404).json({ error: "Selected task not found." });
            verifiedTaskId = task._id;
        }
        const { report, file } = await createStructuredReport({
            ...req.validatedBody,
            agentId: verifiedAgentId,
            taskId: verifiedTaskId,
            userId: req.user.id,
            generationMetadata: { agentName, source: "manual_or_api" },
        });
        return res.status(201).json({ report, file });
    } catch (err) {
        return next(err);
    }
});

router.get("/:id", async (req, res, next) => {
    try {
        const report = await repos.reports.findOne({ _id: req.params.id, userId: req.user.id });
        if (!report) return res.status(404).json({ error: "Report not found." });
        const file = report.fileId
            ? await repos.generatedFiles.findOne({ _id: report.fileId, userId: req.user.id })
            : null;
        return res.json({
            report: {
                ...report,
                file: file
                    ? {
                          _id: file._id,
                          originalName: file.originalName,
                          size: file.size,
                          format: file.format,
                          downloadUrl: `/api/v1/files/${file._id}/download`,
                      }
                    : null,
            },
        });
    } catch (err) {
        return next(err);
    }
});

router.patch("/:id", validateBody(updateReportSchema), async (req, res, next) => {
    try {
        const existing = await repos.reports.findOne({ _id: req.params.id, userId: req.user.id });
        if (!existing) return res.status(404).json({ error: "Report not found." });

        const updated = await repos.reports.updateOne(
            { _id: req.params.id, userId: req.user.id },
            { $set: req.validatedBody }
        );
        return res.json({ report: updated });
    } catch (err) {
        return next(err);
    }
});

router.delete("/:id", async (req, res, next) => {
    try {
        const ok = await deleteStructuredReport(req.user.id, req.params.id);
        if (!ok) return res.status(404).json({ error: "Report not found." });
        return res.json({ success: true });
    } catch (err) {
        return next(err);
    }
});

export default router;
