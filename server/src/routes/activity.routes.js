import express from "express";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { parsePagination } from "../middleware/validate.js";

const router = express.Router();
router.use(requireAuth);

router.get("/", async (req, res, next) => {
    try {
        const { page, limit, skip } = parsePagination(req.query, { page: 1, limit: 40, maxLimit: 100 });
        const filter = { userId: req.user.id };
        if (req.query.severity && req.query.severity !== "all") {
            filter.severity = String(req.query.severity);
        }
        if (req.query.agentId) {
            filter.agentId = String(req.query.agentId);
        }
        if (req.query.eventType) {
            filter.eventType = { $regex: String(req.query.eventType), $options: "i" };
        }

        const [events, total] = await Promise.all([
            repos.activityEvents.find(filter, { sort: { createdAt: -1 }, skip, limit }),
            repos.activityEvents.count(filter),
        ]);
        return res.json({ events, pagination: { page, limit, total } });
    } catch (err) {
        return next(err);
    }
});

export default router;
