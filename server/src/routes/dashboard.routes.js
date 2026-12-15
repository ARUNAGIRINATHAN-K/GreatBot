import express from "express";
import { repos } from "../db/repositories.js";
import { requireAuth } from "../middleware/auth.js";
import { STATES } from "../runtime/stateMachine.js";
import { getDatabaseMode } from "../config/database.js";
import { getQueueMode } from "../queues/queueManager.js";
import { getProviderCatalog } from "../ai/modelRouter.js";

const router = express.Router();
router.use(requireAuth);

router.get("/", async (req, res, next) => {
    try {
        const userId = req.user.id;
        const [
            agents,
            recentTasksRaw,
            totalTasks,
            tasksCompleted,
            tasksRunning,
            failedTasks,
            pendingApprovals,
            pendingApprovalsTotal,
            upcomingSchedules,
            activeSchedulesTotal,
            recentActivity,
            recentNotifications,
            unreadNotifications,
            totalMemories,
        ] = await Promise.all([
            repos.agents.find({ userId, deletedAt: null }, { sort: { createdAt: -1 } }),
            repos.tasks.find({ userId }, { sort: { createdAt: -1 }, limit: 6 }),
            repos.tasks.count({ userId }),
            repos.tasks.count({ userId, status: STATES.COMPLETED }),
            repos.tasks.count({ userId, status: { $in: [STATES.QUEUED, STATES.PLANNING, STATES.RUNNING] } }),
            repos.tasks.count({ userId, status: STATES.FAILED }),
            repos.approvals.find({ userId, status: "pending" }, { sort: { createdAt: -1 }, limit: 5 }),
            repos.approvals.count({ userId, status: "pending" }),
            repos.scheduledJobs.find({ userId, enabled: true }, { sort: { nextRunAt: 1 }, limit: 5 }),
            repos.scheduledJobs.count({ userId, enabled: true }),
            repos.activityEvents.find({ userId }, { sort: { createdAt: -1 }, limit: 8 }),
            repos.notifications.find({ userId }, { sort: { createdAt: -1 }, limit: 5 }),
            repos.notifications.count({ userId, read: false }),
            repos.memories.count({ userId }),
        ]);

        const agentMap = new Map(agents.map((a) => [String(a._id), { _id: a._id, name: a.name, avatar: a.avatar, status: a.status }]));
        const recentTasks = recentTasksRaw.map((t) => ({
            ...t,
            botId: agentMap.get(String(t.agentId)) || { _id: t.agentId, name: "Agent", avatar: "/character_1.png" },
        }));

        const activeBots = agents.filter((a) => a.status !== "paused");
        const providers = getProviderCatalog();

        return res.json({
            stats: {
                totalBots: agents.length,
                activeBots: activeBots.length,
                tasksCompleted,
                tasksRunning,
                failedTasks,
                totalTasks,
                pendingApprovals: pendingApprovalsTotal,
                activeSchedules: activeSchedulesTotal,
                totalMemories,
                unreadNotifications,
            },
            activeBots,
            recentBots: agents.slice(0, 6),
            recentTasks,
            pendingApprovals,
            upcomingSchedules,
            recentActivity,
            recentNotifications,
            systemHealth: {
                databaseMode: getDatabaseMode(),
                queueMode: getQueueMode(),
                configuredProviders: providers.filter((p) => p.configured).map((p) => p.id),
            },
        });
    } catch (err) {
        return next(err);
    }
});

export default router;
