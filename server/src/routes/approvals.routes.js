import express from "express";
import { z } from "zod";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { approveRequest, expireStaleApprovals, rejectRequest } from "../modules/approvals/approvalService.js";

const router = express.Router();
router.use(requireAuth);

const decisionSchema = z.object({
    note: z.string().max(500).optional().default(""),
});

router.get("/", async (req, res, next) => {
    try {
        await expireStaleApprovals(req.user.id);
        const filter = { userId: req.user.id };
        if (req.query.status && req.query.status !== "all") {
            filter.status = String(req.query.status);
        }
        const approvals = await repos.approvals.find(filter, { sort: { createdAt: -1 }, limit: 100 });
        return res.json({ approvals });
    } catch (err) {
        return next(err);
    }
});

router.post("/:id/approve", validateBody(decisionSchema), async (req, res, next) => {
    try {
        const approval = await approveRequest({
            userId: req.user.id,
            approvalId: req.params.id,
            note: req.validatedBody.note,
        });
        if (!approval) return res.status(404).json({ error: "Approval request not found." });
        return res.json({ approval });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.post("/:id/reject", validateBody(decisionSchema), async (req, res, next) => {
    try {
        const approval = await rejectRequest({
            userId: req.user.id,
            approvalId: req.params.id,
            note: req.validatedBody.note,
        });
        if (!approval) return res.status(404).json({ error: "Approval request not found." });
        return res.json({ approval });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

export default router;
