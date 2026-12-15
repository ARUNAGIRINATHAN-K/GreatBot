import express from "express";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { parsePagination } from "../middleware/validate.js";

const router = express.Router();
router.use(requireAuth);

router.get("/", async (req, res, next) => {
    try {
        const { page, limit, skip } = parsePagination(req.query, { page: 1, limit: 50, maxLimit: 150 });
        const filter = { userId: req.user.id };

        if (req.query.severity && req.query.severity !== "all") {
            filter.severity = String(req.query.severity);
        }
        if (req.query.status && req.query.status !== "all") {
            filter.status = String(req.query.status);
        }
        if (req.query.agentId && req.query.agentId !== "all") {
            filter.agentId = String(req.query.agentId);
        }
        if (req.query.taskId && req.query.taskId !== "all") {
            filter.$or = [{ taskId: String(req.query.taskId) }, { parentTaskId: String(req.query.taskId) }];
        }
        if (req.query.eventType && req.query.eventType !== "all") {
            const escapedEventType = String(req.query.eventType)
                .slice(0, 80)
                .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            filter.eventType = { $regex: escapedEventType, $options: "i" };
        }

        if (req.query.from || req.query.to) {
            filter.createdAt = {};
            if (req.query.from) {
                const fromDate = new Date(String(req.query.from));
                if (!Number.isNaN(fromDate.getTime())) {
                    filter.createdAt.$gte = fromDate.toISOString();
                }
            }
            if (req.query.to) {
                const toDate = new Date(String(req.query.to));
                if (!Number.isNaN(toDate.getTime())) {
                    // Include full end day if date-only string provided
                    if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to))) {
                        toDate.setUTCHours(23, 59, 59, 999);
                    }
                    filter.createdAt.$lte = toDate.toISOString();
                }
            }
            if (Object.keys(filter.createdAt).length === 0) {
                delete filter.createdAt;
            }
        }

        const [events, total, agents, tasks] = await Promise.all([
            repos.activityEvents.find(filter, { sort: { createdAt: -1 }, skip, limit }),
            repos.activityEvents.count(filter),
            repos.agents.find({ userId: req.user.id }),
            repos.tasks.find({ userId: req.user.id }, { sort: { createdAt: -1 }, limit: 100 }),
        ]);

        const agentMap = new Map(agents.map((a) => [String(a._id), { _id: a._id, name: a.name, avatar: a.avatar }]));
        const taskMap = new Map(tasks.map((t) => [String(t._id), { _id: t._id, title: t.title, status: t.status }]));

        const hydrated = events.map((ev) => ({
            ...ev,
            agent: ev.agentId ? agentMap.get(String(ev.agentId)) || null : null,
            task: ev.taskId ? taskMap.get(String(ev.taskId)) || null : null,
        }));

        return res.json({ events: hydrated, pagination: { page, limit, total } });
    } catch (err) {
        return next(err);
    }
});

export default router;
