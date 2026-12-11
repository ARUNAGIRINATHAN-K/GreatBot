import express from "express";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();
router.use(requireAuth);

router.get("/", async (req, res, next) => {
    try {
        const filter = { userId: req.user.id };
        if (req.query.unread === "1") filter.read = false;
        const [notifications, unreadCount] = await Promise.all([
            repos.notifications.find(filter, { sort: { createdAt: -1 }, limit: 60 }),
            repos.notifications.count({ userId: req.user.id, read: false }),
        ]);
        return res.json({ notifications, unreadCount });
    } catch (err) {
        return next(err);
    }
});

router.patch("/:id/read", async (req, res, next) => {
    try {
        const updated = await repos.notifications.updateOne(
            { _id: req.params.id, userId: req.user.id },
            { $set: { read: true } }
        );
        if (!updated) return res.status(404).json({ error: "Notification not found." });
        return res.json({ notification: updated });
    } catch (err) {
        return next(err);
    }
});

router.post("/read-all", async (req, res, next) => {
    try {
        await repos.notifications.updateMany({ userId: req.user.id, read: false }, { $set: { read: true } });
        return res.json({ success: true });
    } catch (err) {
        return next(err);
    }
});

export default router;
