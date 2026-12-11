import { repos } from "../../db/repositories.js";
import { emitToUser } from "../../sockets/socketServer.js";

export async function recordActivity({
    userId,
    agentId = null,
    parentTaskId = null,
    taskId = null,
    taskStepId = null,
    eventType,
    status = "info",
    severity = "info",
    description,
    metadata = {},
}) {
    const resolvedStatus =
        status ||
        (severity === "error"
            ? "failed"
            : severity === "success"
            ? "completed"
            : severity === "warning"
            ? "warning"
            : "info");

    const event = await repos.activityEvents.create({
        userId: String(userId),
        agentId: agentId ? String(agentId) : null,
        parentTaskId: parentTaskId ? String(parentTaskId) : null,
        taskId: taskId ? String(taskId) : null,
        taskStepId: taskStepId ? String(taskStepId) : null,
        eventType,
        status: resolvedStatus,
        severity,
        description,
        metadata,
    });
    emitToUser(userId, "activity:created", event);
    return event;
}

export async function createNotification({
    userId,
    title,
    message,
    category = "task",
    relatedTaskId = null,
    relatedApprovalId = null,
    actionUrl = "",
}) {
    const notification = await repos.notifications.create({
        userId: String(userId),
        title,
        message,
        category,
        read: false,
        relatedTaskId: relatedTaskId ? String(relatedTaskId) : null,
        relatedApprovalId: relatedApprovalId ? String(relatedApprovalId) : null,
        actionUrl,
    });
    emitToUser(userId, "notification:created", notification);
    return notification;
}
