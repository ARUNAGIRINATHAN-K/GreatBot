import { repos } from "../../db/repositories.js";
import { STATES } from "../../runtime/stateMachine.js";
import { createNotification, recordActivity } from "../activity/activityService.js";
import { emitToUser } from "../../sockets/socketServer.js";
import { enqueueAgentTask } from "../../queues/queueManager.js";

export async function expireStaleApprovals(userId = null) {
    const filter = { status: "pending" };
    if (userId) filter.userId = String(userId);
    const pending = await repos.approvals.find(filter);
    const now = Date.now();

    for (const app of pending) {
        if (app.expiresAt && Date.parse(app.expiresAt) < now) {
            await repos.approvals.updateOne(
                { _id: app._id },
                { $set: { status: "expired", decidedAt: new Date().toISOString() } }
            );
            await repos.tasks.updateOne(
                { _id: app.taskId, status: STATES.WAITING_APPROVAL },
                { $set: { status: STATES.FAILED, error: "Approval request expired.", pendingApprovalId: null } }
            );
        }
    }
}

export async function approveRequest({ userId, approvalId, note = "" }) {
    await expireStaleApprovals(userId);
    const approval = await repos.approvals.findOne({ _id: String(approvalId), userId: String(userId) });
    if (!approval) return null;
    if (approval.status !== "pending") {
        throw new Error(`Approval is already "${approval.status}".`);
    }

    const decidedAt = new Date().toISOString();
    const updatedApproval = await repos.approvals.updateOne(
        { _id: approval._id, userId: String(userId) },
        { $set: { status: "approved", decidedAt, decisionNote: note } }
    );

    const task = await repos.tasks.findOne({ _id: approval.taskId, userId: String(userId) });
    if (task && task.status === STATES.WAITING_APPROVAL) {
        const cp = task.checkpoint || {};
        const pendingToolCall = cp.pendingToolCall || {
            id: `approved_${approval._id}`,
            name: approval.toolName,
            args: approval.args || {},
            stepNumber: approval.stepNumber || 1,
            approvalId: approval._id,
        };

        const updatedTask = await repos.tasks.updateOne(
            { _id: task._id },
            {
                $set: {
                    status: STATES.QUEUED,
                    pendingApprovalId: null,
                    checkpoint: {
                        ...cp,
                        pendingToolCall: null,
                        approvedToolCall: { ...pendingToolCall, approvalId: approval._id },
                    },
                },
                $push: {
                    executionLogs: {
                        type: "approval_granted",
                        toolName: approval.toolName,
                        message: `User approved "${approval.toolName}". Resuming task execution.`,
                        timestamp: decidedAt,
                    },
                },
            }
        );

        emitToUser(userId, "task:updated", updatedTask);
        await enqueueAgentTask(task._id);
    }

    emitToUser(userId, "approval:resolved", updatedApproval);
    await recordActivity({
        userId,
        agentId: approval.agentId,
        taskId: approval.taskId,
        eventType: "approval.approved",
        severity: "success",
        description: `Approved action "${approval.toolName}"`,
        metadata: { approvalId: approval._id, note },
    });

    return updatedApproval;
}

export async function rejectRequest({ userId, approvalId, note = "" }) {
    await expireStaleApprovals(userId);
    const approval = await repos.approvals.findOne({ _id: String(approvalId), userId: String(userId) });
    if (!approval) return null;
    if (approval.status !== "pending") {
        throw new Error(`Approval is already "${approval.status}".`);
    }

    const decidedAt = new Date().toISOString();
    const updatedApproval = await repos.approvals.updateOne(
        { _id: approval._id, userId: String(userId) },
        { $set: { status: "rejected", decidedAt, decisionNote: note } }
    );

    const task = await repos.tasks.findOne({ _id: approval.taskId, userId: String(userId) });
    if (task && task.status === STATES.WAITING_APPROVAL) {
        const updatedTask = await repos.tasks.updateOne(
            { _id: task._id },
            {
                $set: {
                    status: STATES.FAILED,
                    pendingApprovalId: null,
                    error: `Action "${approval.toolName}" was rejected by user${note ? `: ${note}` : "."}`,
                    completedAt: decidedAt,
                },
                $push: {
                    executionLogs: {
                        type: "failed",
                        toolName: approval.toolName,
                        message: `User rejected "${approval.toolName}". Task halted safely.`,
                        timestamp: decidedAt,
                    },
                },
            }
        );
        emitToUser(userId, "task:updated", updatedTask);
    }

    emitToUser(userId, "approval:resolved", updatedApproval);
    await recordActivity({
        userId,
        agentId: approval.agentId,
        taskId: approval.taskId,
        eventType: "approval.rejected",
        severity: "warning",
        description: `Rejected action "${approval.toolName}"`,
        metadata: { approvalId: approval._id, note },
    });
    await createNotification({
        userId,
        title: `Action Rejected: ${approval.toolName}`,
        message: `Task execution stopped after you rejected "${approval.toolName}".`,
        category: "approval",
        relatedTaskId: approval.taskId,
        relatedApprovalId: approval._id,
        actionUrl: `/tasks/${approval.taskId}`,
    });

    return updatedApproval;
}
