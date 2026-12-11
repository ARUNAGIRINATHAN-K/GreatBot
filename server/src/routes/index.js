import express from "express";
import authRoutes from "./auth.routes.js";
import usersRoutes from "./users.routes.js";
import agentsRoutes from "./agents.routes.js";
import conversationsRoutes from "./conversations.routes.js";
import tasksRoutes from "./tasks.routes.js";
import memoriesRoutes from "./memories.routes.js";
import schedulesRoutes from "./schedules.routes.js";
import integrationsRoutes from "./integrations.routes.js";
import approvalsRoutes from "./approvals.routes.js";
import activityRoutes from "./activity.routes.js";
import notificationsRoutes from "./notifications.routes.js";
import filesRoutes from "./files.routes.js";
import reportsRoutes from "./reports.routes.js";
import modelsRoutes from "./models.routes.js";
import dashboardRoutes from "./dashboard.routes.js";
import webhooksRoutes from "./webhooks.routes.js";

const router = express.Router();

router.use("/auth", authRoutes);
router.use("/users", usersRoutes);
router.use("/agents", agentsRoutes);
router.use("/conversations", conversationsRoutes);
router.use("/tasks", tasksRoutes);
router.use("/memories", memoriesRoutes);
router.use("/schedules", schedulesRoutes);
router.use("/integrations", integrationsRoutes);
router.use("/approvals", approvalsRoutes);
router.use("/activity", activityRoutes);
router.use("/notifications", notificationsRoutes);
router.use("/files", filesRoutes);
router.use("/reports", reportsRoutes);
router.use("/models", modelsRoutes);
router.use("/dashboard", dashboardRoutes);
router.use("/webhooks", webhooksRoutes);

export default router;
