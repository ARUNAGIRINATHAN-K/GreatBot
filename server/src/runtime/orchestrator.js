import { env } from "../config/env.js";
import { repos } from "../db/repositories.js";
import { generateCompletion } from "../ai/modelRouter.js";
import { buildAgentSystemPrompt } from "../ai/prompts.js";
import { toolRegistry } from "../tools/registry.js";
import "../tools/builtinTools.js";
import { PERMISSION, resolveToolPermission } from "../tools/permissions.js";
import { STATES, assertValidTransition } from "./stateMachine.js";
import {
    acquireTaskLease,
    heartbeatTaskLease,
    releaseTaskLease,
    saveTaskCheckpoint,
} from "./checkpointManager.js";
import { executeMultiAgentParentTask } from "./coordinator.js";
import { createNotification, recordActivity } from "../modules/activity/activityService.js";
import {
    createOrDeduplicateMemory,
    extractAndStoreMemories,
    retrieveRelevantMemories,
} from "../modules/memory/memoryService.js";
import { readUserFileContent } from "../modules/files/fileService.js";
import { emitToUser } from "../sockets/socketServer.js";
import { canonicalizeUrlForDedup, validateResultUrl } from "../tools/search/types.js";
import { sha256 } from "../utils/crypto.js";
import { truncateText } from "../utils/files.js";

const runningAbortControllers = new Map();

export function buildSearchTelemetry({ searchRuns = [], sourceReferences = [], limitations = [] }) {
    const runs = Array.isArray(searchRuns) ? searchRuns : [];
    const verifiedSources = (Array.isArray(sourceReferences) ? sourceReferences : []).filter((s) =>
        Boolean(validateResultUrl(s?.url))
    );
    const successfulRuns = runs.filter((r) => r.ok && Number(r.resultCount || 0) > 0);
    const failedRuns = runs.filter((r) => !r.ok || Number(r.resultCount || 0) === 0);

    const selectedProviders = Array.from(
        new Set(successfulRuns.map((r) => r.providerName || r.provider).filter(Boolean))
    );
    const providersTried = Array.from(
        new Set(
            runs.flatMap((r) => (Array.isArray(r.providersTried) && r.providersTried.length ? r.providersTried : [r.provider].filter(Boolean)))
        )
    );
    const uniqueLimitations = Array.from(new Set((limitations || []).filter(Boolean)));
    if (failedRuns.length > 0 && successfulRuns.length > 0) {
        uniqueLimitations.push(
            `${failedRuns.length} of ${runs.length} search quer${runs.length === 1 ? "y" : "ies"} failed or returned 0 results; findings are based on the ${successfulRuns.length} query run(s) that succeeded.`
        );
    }

    return {
        searchAttempted: runs.length > 0,
        selectedProviders,
        providersTried,
        fallbackUsed: runs.some((r) => Boolean(r.fallbackUsed)),
        totalQueries: runs.length,
        successfulQueries: successfulRuns.length,
        failedQueries: failedRuns.length,
        sourcesRetrieved: verifiedSources.length,
        limitationNote: uniqueLimitations.join(" "),
        runs: runs.slice(-25),
    };
}

export function evaluateResearchCompletion({
    task,
    searchRuns = [],
    sourceReferences = [],
    limitations = [],
    finalMarkdown = "",
}) {
    const telemetry = buildSearchTelemetry({ searchRuns, sourceReferences, limitations });
    const hasSearchFailureWithNoEvidence =
        telemetry.searchAttempted && telemetry.successfulQueries === 0 && telemetry.sourcesRetrieved === 0;

    if (hasSearchFailureWithNoEvidence) {
        const failedSummaries = telemetry.runs
            .filter((r) => !r.ok)
            .map((r) => `- Query "${r.query}": ${r.error || "0 usable results returned"}`)
            .join("\n");
        const providersLabel = telemetry.providersTried.length
            ? telemetry.providersTried.join(", ")
            : "none configured";
        const reason = `Research blocked: web search retrieved 0 usable sources across provider(s): ${providersLabel}. ${
            telemetry.runs[telemetry.runs.length - 1]?.error || "Configure a supported search provider API key and retry."
        }`;

        const blockedMarkdown = [
            `# Research Blocked — No Usable Web Sources Retrieved`,
            ``,
            `This research task for **"${task?.title || task?.objective || "Research Objective"}"** could not be completed because web search did not return any usable results.`,
            ``,
            `## Search Diagnostics`,
            `- **Providers attempted:** ${providersLabel}`,
            `- **Queries executed:** ${telemetry.totalQueries} (${telemetry.failedQueries} failed / 0 results)`,
            `- **Verified sources retrieved:** 0`,
            ``,
            failedSummaries ? `### Failure Details\n${failedSummaries}` : "",
            ``,
            `## Next Steps`,
            `Configure at least one reliable search provider in server environment variables (\`TAVILY_API_KEY\`, \`BRAVE_SEARCH_API_KEY\`, \`EXA_API_KEY\`, \`SERPER_API_KEY\`, or \`SEARXNG_BASE_URL\`) and retry this task.`,
        ]
            .filter((line) => line !== "")
            .join("\n");

        return {
            allowed: false,
            status: STATES.BLOCKED,
            partial: false,
            reason,
            finalResult: blockedMarkdown,
            telemetry,
        };
    }

    const partial = Boolean(
        telemetry.searchAttempted &&
            (telemetry.failedQueries > 0 || telemetry.fallbackUsed || telemetry.limitationNote)
    );

    let output = String(finalMarkdown || "").trim();
    if (partial && telemetry.limitationNote && !/limitation|fallback|partial/i.test(output)) {
        output = `${output}\n\n---\n### Research Notes & Limitations\n${telemetry.limitationNote}`;
    }

    return {
        allowed: true,
        status: STATES.COMPLETED,
        partial,
        reason: "",
        finalResult: output,
        telemetry,
    };
}

export function abortLocalTaskExecution(taskId, reason = "cancelled_by_user") {
    const controller = runningAbortControllers.get(String(taskId));
    if (controller) {
        controller.abort(reason);
        return true;
    }
    return false;
}

async function appendTaskLog(taskId, userId, entry) {
    const log = { timestamp: new Date().toISOString(), ...entry };
    const updated = await repos.tasks.updateOne(
        { _id: String(taskId) },
        { $push: { executionLogs: log } }
    );
    emitToUser(userId, "task:step", { taskId: String(taskId), log });
    return updated;
}

async function transitionTask(task, nextStatus, extraSet = {}) {
    assertValidTransition(task.status, nextStatus);
    const updated = await repos.tasks.updateOne(
        { _id: String(task._id) },
        { $set: { status: nextStatus, ...extraSet } }
    );
    emitToUser(task.userId, "task:updated", updated);
    return updated;
}

async function executeSingleTask(taskId) {
    let task = await repos.tasks.findById(taskId);
    if (!task) return null;

    if ([STATES.COMPLETED, STATES.CANCELLED, STATES.PAUSED, STATES.WAITING_APPROVAL].includes(task.status)) {
        return task;
    }

    const user = await repos.users.findById(task.userId);
    const agent = await repos.agents.findOne({ _id: task.agentId, userId: task.userId });
    if (!user || !agent) {
        return transitionTask(task, STATES.FAILED, {
            error: "Assigned user or agent no longer exists.",
            completedAt: new Date().toISOString(),
        });
    }

    const controller = new AbortController();
    runningAbortControllers.set(String(task._id), controller);
    const timeoutId = setTimeout(() => controller.abort("task_timeout"), env.taskTimeoutMs);
    timeoutId.unref?.();

    const startedAtMs = task.startedAt ? Date.parse(task.startedAt) : Date.now();
    const startedAtIso = task.startedAt || new Date(startedAtMs).toISOString();

    try {
        await acquireTaskLease(task._id);
        task = await transitionTask(task, STATES.PLANNING, { startedAt: startedAtIso, progress: 10, error: "" });
        await appendTaskLog(task._id, task.userId, {
            type: "planning",
            message: `Agent "${agent.name}" retrieving memory context and creating execution plan...`,
        });

        await recordActivity({
            userId: task.userId,
            agentId: agent._id,
            parentTaskId: task.parentTaskId || null,
            taskId: task._id,
            eventType: "task.started",
            status: "running",
            description: `Started task "${task.title}" with ${agent.name}`,
        });

        const memories = agent.memoryConfig?.enabled !== false
            ? await retrieveRelevantMemories({
                  userId: task.userId,
                  agentId: agent._id,
                  query: `${task.title} ${task.objective}`,
                  limit: agent.memoryConfig?.maxContextMemories || 8,
              })
            : [];

        const availableTools = toolRegistry.getToolsForAgent({ agent, user });
        const modelDeclarations = toolRegistry.toModelDeclarations(availableTools);
        const systemInstruction = buildAgentSystemPrompt({ agent, memories, mode: "task" });

        // Restore from checkpoint if resuming
        const cp = task.checkpoint || {};
        const sharedSection = task.sharedContext
            ? `\n\n--- Summarized Context From Completed Upstream Subtasks ---\n${task.sharedContext}`
            : "";
        let messages = Array.isArray(cp.messages) && cp.messages.length > 0
            ? [...cp.messages]
            : [
                  {
                      role: "user",
                      content: `Objective: ${task.objective}${
                          task.description && task.description !== task.objective ? `\nDetails: ${task.description}` : ""
                      }${sharedSection}`,
                  },
              ];
        let currentStep = Number(cp.currentStep || 0);
        const completedIdempotencyKeys = new Set(Array.isArray(cp.idempotencyKeys) ? cp.idempotencyKeys : []);
        const generatedFiles = Array.isArray(task.generatedFiles) ? [...task.generatedFiles] : [];
        const browserActivity = Array.isArray(task.browserActivity) ? [...task.browserActivity] : [];
        const sourceReferences = Array.isArray(task.sourceReferences) ? [...task.sourceReferences] : [];
        const searchRuns = Array.isArray(task.searchTelemetry?.runs) ? [...task.searchTelemetry.runs] : [];
        const limitations = [];
        const queryCache = new Map();
        let consecutiveSearchFailures = 0;
        let researchAnalysisLogged = false;

        const executionPlan = Array.isArray(task.executionPlan) && task.executionPlan.length > 0
            ? [...task.executionPlan]
            : [
                  { step: 1, title: "Retrieve context & analyze objective", status: "completed" },
                  { step: 2, title: "Execute authorized tools & gather findings", status: "running" },
                  { step: 3, title: "Synthesize final deliverable & persist memory", status: "pending" },
              ];

        task = await transitionTask(task, STATES.RUNNING, { executionPlan, currentStep, progress: 25 });

        const maxSteps = Math.min(env.maxTaskSteps, agent.modelConfig?.maxSteps || 10);

        const recordUniqueSourceReference = (ref) => {
            const validUrl = validateResultUrl(ref?.url);
            if (!validUrl) return;
            const canonical = canonicalizeUrlForDedup(validUrl);
            if (!canonical) return;
            const existingIdx = sourceReferences.findIndex(
                (r) => canonicalizeUrlForDedup(r?.url) === canonical
            );
            const normalized = { ...ref, url: validUrl };
            if (existingIdx === -1) {
                sourceReferences.push(normalized);
            } else {
                sourceReferences[existingIdx] = { ...sourceReferences[existingIdx], ...normalized };
            }
        };

        const buildToolContext = () => ({
            userId: task.userId,
            agentId: agent._id,
            agentName: agent.name,
            taskId: task._id,
            signal: controller.signal,
            queryCache,
            sourceReferences,
            recordGeneratedFile: (f) => generatedFiles.push(f),
            recordBrowserActivity: (a) => browserActivity.push(a),
            recordSourceReference: recordUniqueSourceReference,
            recordSearchRun: (run) => {
                searchRuns.push(run);
                if (run.ok && run.resultCount > 0) {
                    consecutiveSearchFailures = 0;
                } else {
                    consecutiveSearchFailures += 1;
                }
            },
            recordLimitation: (note) => {
                if (note && !limitations.includes(note)) {
                    limitations.push(note);
                }
            },
            recordExecutionEvent: async (ev) => {
                await appendTaskLog(task._id, task.userId, ev);
            },
        });

        // If resuming from an approved tool call, execute that exact approved call first
        if (cp.approvedToolCall && cp.approvedToolCall.approvalId) {
            const tc = cp.approvedToolCall;
            const idempKey = tc.idempotencyKey || sha256(`${task._id}:${tc.stepNumber}:${tc.name}:${JSON.stringify(tc.args)}`);

            if (!completedIdempotencyKeys.has(idempKey)) {
                await appendTaskLog(task._id, task.userId, {
                    type: "tool_approved",
                    toolName: tc.name,
                    message: `Executing approved action: ${tc.name}`,
                });

                const stepStart = Date.now();
                try {
                    const toolRes = await toolRegistry.executeTool({
                        name: tc.name,
                        args: tc.args,
                        context: buildToolContext(),
                    });
                    completedIdempotencyKeys.add(idempKey);
                    const stepDoc = await repos.taskSteps.updateOne(
                        { taskId: String(task._id), stepNumber: tc.stepNumber },
                        {
                            $set: {
                                status: "completed",
                                output: toolRes.output,
                                durationMs: Date.now() - stepStart,
                            },
                        },
                        { upsert: true }
                    );
                    messages.push({ role: "tool", toolCallId: tc.id, toolName: tc.name, content: toolRes.output });
                    await appendTaskLog(task._id, task.userId, {
                        type: "tool_result",
                        toolName: tc.name,
                        message: toolRes.summary || `Completed ${tc.name}`,
                    });
                    await recordActivity({
                        userId: task.userId,
                        agentId: agent._id,
                        parentTaskId: task.parentTaskId || null,
                        taskId: task._id,
                        taskStepId: stepDoc?._id || null,
                        eventType: "tool.executed",
                        status: "completed",
                        severity: "success",
                        description: toolRes.summary || `Executed approved tool ${tc.name}`,
                        metadata: { toolName: tc.name },
                    });
                } catch (toolErr) {
                    await repos.taskSteps.updateOne(
                        { taskId: String(task._id), stepNumber: tc.stepNumber },
                        { $set: { status: "failed", error: toolErr.message, durationMs: Date.now() - stepStart } },
                        { upsert: true }
                    );
                    messages.push({ role: "tool", toolCallId: tc.id, toolName: tc.name, content: `Error: ${toolErr.message}` });
                    await appendTaskLog(task._id, task.userId, {
                        type: "tool_error",
                        toolName: tc.name,
                        message: `Approved tool ${tc.name} failed: ${toolErr.message}`,
                    });
                }
            }

            await saveTaskCheckpoint(task._id, {
                currentStep,
                messages,
                idempotencyKeys: Array.from(completedIdempotencyKeys),
                approvedToolCall: null,
            });
            await repos.tasks.updateOne(
                { _id: task._id },
                { $set: { pendingApprovalId: null, generatedFiles, browserActivity, sourceReferences } }
            );
        }

        let finalMarkdown = "";

        while (currentStep < maxSteps) {
            const latest = await repos.tasks.findById(task._id);
            if (!latest || latest.status === STATES.CANCELLED || controller.signal.aborted) {
                const reason = controller.signal.reason === "task_timeout" ? "Task exceeded execution timeout." : "Task cancelled by user.";
                const targetStatus = controller.signal.reason === "task_timeout" ? STATES.FAILED : STATES.CANCELLED;
                if (latest && latest.status !== STATES.CANCELLED) {
                    await transitionTask(latest, targetStatus, {
                        error: reason,
                        completedAt: new Date().toISOString(),
                        durationMs: Date.now() - startedAtMs,
                    });
                }
                await releaseTaskLease(task._id);
                return repos.tasks.findById(task._id);
            }
            if (latest.status === STATES.PAUSED) {
                await saveTaskCheckpoint(task._id, {
                    currentStep,
                    messages,
                    idempotencyKeys: Array.from(completedIdempotencyKeys),
                });
                await releaseTaskLease(task._id);
                return latest;
            }

            await heartbeatTaskLease(task._id);

            if (sourceReferences.length > 0 && !researchAnalysisLogged) {
                researchAnalysisLogged = true;
                await appendTaskLog(task._id, task.userId, {
                    type: "research_analysis_started",
                    sourcesCount: sourceReferences.length,
                    message: `Research analysis started with ${sourceReferences.length} verified source${sourceReferences.length === 1 ? "" : "s"}.`,
                });
            }

            const completion = await generateCompletion({
                userId: task.userId,
                provider: agent.modelConfig?.provider || user.preferences?.defaultProvider || "auto",
                model: agent.modelConfig?.model || user.preferences?.defaultModel,
                systemInstruction,
                messages,
                tools: modelDeclarations,
            });

            if (!completion.toolCalls || completion.toolCalls.length === 0) {
                finalMarkdown = completion.text || "";
                break;
            }

            messages.push({
                role: "assistant",
                content: completion.text || "",
                toolCalls: completion.toolCalls,
            });

            for (const tc of completion.toolCalls) {
                currentStep += 1;
                const tool = toolRegistry.get(tc.name);
                const perm = resolveToolPermission({ tool, agent, user });
                const idempKey = sha256(`${task._id}:${currentStep}:${tc.name}:${JSON.stringify(tc.args || {})}`);

                if (perm.decision === PERMISSION.DENY) {
                    const stepDoc = await repos.taskSteps.create({
                        taskId: String(task._id),
                        userId: task.userId,
                        stepNumber: currentStep,
                        description: `Denied tool ${tc.name}`,
                        toolName: tc.name,
                        idempotencyKey: idempKey,
                        input: tc.args,
                        status: "failed",
                        error: perm.reason,
                    });
                    messages.push({ role: "tool", toolCallId: tc.id, toolName: tc.name, content: `Permission denied: ${perm.reason}` });
                    await appendTaskLog(task._id, task.userId, {
                        type: "tool_error",
                        toolName: tc.name,
                        message: `Blocked "${tc.name}": ${perm.reason}`,
                    });
                    await recordActivity({
                        userId: task.userId,
                        agentId: agent._id,
                        parentTaskId: task.parentTaskId || null,
                        taskId: task._id,
                        taskStepId: stepDoc._id,
                        eventType: "tool.denied",
                        status: "warning",
                        severity: "warning",
                        description: `Denied tool "${tc.name}": ${perm.reason}`,
                    });
                    continue;
                }

                if (perm.decision === PERMISSION.APPROVAL_REQUIRED) {
                    const expiresAt = new Date(Date.now() + env.approvalTtlMs).toISOString();
                    const approval = await repos.approvals.create({
                        userId: task.userId,
                        taskId: String(task._id),
                        agentId: String(agent._id),
                        stepNumber: currentStep,
                        toolName: tc.name,
                        requestedAction: `${agent.name} requested to execute "${tc.name}"`,
                        args: tc.args || {},
                        reason: perm.reason,
                        status: "pending",
                        expiresAt,
                    });

                    const stepDoc = await repos.taskSteps.create({
                        taskId: String(task._id),
                        userId: task.userId,
                        stepNumber: currentStep,
                        description: `Awaiting approval for ${tc.name}`,
                        toolName: tc.name,
                        idempotencyKey: idempKey,
                        input: tc.args,
                        status: "waiting_approval",
                    });

                    await saveTaskCheckpoint(task._id, {
                        currentStep,
                        messages,
                        idempotencyKeys: Array.from(completedIdempotencyKeys),
                        pendingToolCall: {
                            ...tc,
                            stepNumber: currentStep,
                            idempotencyKey: idempKey,
                            approvalId: approval._id,
                        },
                    });

                    task = await transitionTask(task, STATES.WAITING_APPROVAL, {
                        currentStep,
                        pendingApprovalId: approval._id,
                        generatedFiles,
                        browserActivity,
                        sourceReferences,
                    });

                    await appendTaskLog(task._id, task.userId, {
                        type: "approval_requested",
                        toolName: tc.name,
                        message: `Paused for human approval before running "${tc.name}".`,
                        details: JSON.stringify(tc.args || {}, null, 2),
                    });

                    emitToUser(task.userId, "approval:created", approval);

                    await recordActivity({
                        userId: task.userId,
                        agentId: agent._id,
                        parentTaskId: task.parentTaskId || null,
                        taskId: task._id,
                        taskStepId: stepDoc._id,
                        eventType: "approval.requested",
                        status: "pending",
                        severity: "warning",
                        description: `Approval required for "${tc.name}" in task "${task.title}"`,
                        metadata: { approvalId: approval._id, toolName: tc.name },
                    });

                    if (user.preferences?.notifyOnApproval !== false) {
                        await createNotification({
                            userId: task.userId,
                            title: `Approval Required: ${tc.name}`,
                            message: `${agent.name} paused "${task.title}" awaiting your confirmation to run ${tc.name}.`,
                            category: "approval",
                            relatedTaskId: task._id,
                            relatedApprovalId: approval._id,
                            actionUrl: `/tasks/${task._id}`,
                        });
                    }

                    await releaseTaskLease(task._id);
                    return task;
                }

                // ALLOW -> execute tool now
                const stepStart = Date.now();
                await appendTaskLog(task._id, task.userId, {
                    type: "tool_call",
                    toolName: tc.name,
                    message: `Running tool "${tc.name}"...`,
                });

                try {
                    const toolRes = await toolRegistry.executeTool({
                        name: tc.name,
                        args: tc.args,
                        context: buildToolContext(),
                    });

                    completedIdempotencyKeys.add(idempKey);
                    const stepDoc = await repos.taskSteps.create({
                        taskId: String(task._id),
                        userId: task.userId,
                        stepNumber: currentStep,
                        description: toolRes.summary || `Executed ${tc.name}`,
                        toolName: tc.name,
                        idempotencyKey: idempKey,
                        input: tc.args,
                        output: toolRes.output,
                        status: "completed",
                        durationMs: Date.now() - stepStart,
                    });

                    messages.push({ role: "tool", toolCallId: tc.id, toolName: tc.name, content: toolRes.output });
                    await appendTaskLog(task._id, task.userId, {
                        type: "tool_result",
                        toolName: tc.name,
                        message: toolRes.summary || `Completed ${tc.name}`,
                    });
                    await recordActivity({
                        userId: task.userId,
                        agentId: agent._id,
                        parentTaskId: task.parentTaskId || null,
                        taskId: task._id,
                        taskStepId: stepDoc._id,
                        eventType: "tool.executed",
                        status: "completed",
                        severity: "success",
                        description: toolRes.summary || `Completed ${tc.name}`,
                        metadata: { toolName: tc.name, durationMs: Date.now() - stepStart },
                    });
                } catch (toolErr) {
                    const stepDoc = await repos.taskSteps.create({
                        taskId: String(task._id),
                        userId: task.userId,
                        stepNumber: currentStep,
                        description: `Tool ${tc.name} failed`,
                        toolName: tc.name,
                        idempotencyKey: idempKey,
                        input: tc.args,
                        status: "failed",
                        durationMs: Date.now() - stepStart,
                        error: toolErr.message,
                    });
                    messages.push({ role: "tool", toolCallId: tc.id, toolName: tc.name, content: `Tool error: ${toolErr.message}` });
                    await appendTaskLog(task._id, task.userId, {
                        type: "tool_error",
                        toolName: tc.name,
                        message: `Tool "${tc.name}" error: ${toolErr.message}`,
                    });
                    await recordActivity({
                        userId: task.userId,
                        agentId: agent._id,
                        parentTaskId: task.parentTaskId || null,
                        taskId: task._id,
                        taskStepId: stepDoc._id,
                        eventType: "tool.failed",
                        status: "failed",
                        severity: "error",
                        description: `Tool "${tc.name}" failed: ${toolErr.message}`,
                        metadata: { toolName: tc.name },
                    });
                }

                const stepProgress = Math.min(90, Math.round(25 + (currentStep / Math.max(1, maxSteps)) * 65));
                const liveTelemetry = searchRuns.length > 0
                    ? buildSearchTelemetry({ searchRuns, sourceReferences, limitations })
                    : null;

                await saveTaskCheckpoint(task._id, {
                    currentStep,
                    messages,
                    idempotencyKeys: Array.from(completedIdempotencyKeys),
                });
                await repos.tasks.updateOne(
                    { _id: task._id },
                    {
                        $set: {
                            currentStep,
                            progress: stepProgress,
                            generatedFiles,
                            browserActivity,
                            sourceReferences,
                            ...(liveTelemetry ? { searchTelemetry: liveTelemetry } : {}),
                        },
                    }
                );

                // Circuit breaker: stop unproductive repeated failing search loops early
                if (consecutiveSearchFailures >= 3 && sourceReferences.length === 0) {
                    await appendTaskLog(task._id, task.userId, {
                        type: "search_failed",
                        message: "Stopped repeated search retries after 3 consecutive failed search attempts with 0 usable results.",
                    });
                    break;
                }
            }

            if (consecutiveSearchFailures >= 3 && sourceReferences.length === 0) {
                break;
            }
        }

        const evaluation = evaluateResearchCompletion({
            task,
            searchRuns,
            sourceReferences,
            limitations,
            finalMarkdown,
        });

        const completedAt = new Date().toISOString();
        const durationMs = Math.max(1, Date.now() - startedAtMs);

        if (!evaluation.allowed && evaluation.status === STATES.BLOCKED) {
            const blockedPlan = executionPlan.map((p, idx) => ({
                ...p,
                status: idx === 0 ? "completed" : idx === 1 ? "failed" : "pending",
            }));

            task = await transitionTask(task, STATES.BLOCKED, {
                executionPlan: blockedPlan,
                currentStep,
                progress: Math.min(90, Math.max(30, Number(task.progress || 30))),
                finalResult: evaluation.finalResult,
                error: evaluation.reason,
                generatedFiles,
                browserActivity,
                sourceReferences,
                searchTelemetry: evaluation.telemetry,
                pendingApprovalId: null,
                completedAt,
                durationMs,
            });

            await appendTaskLog(task._id, task.userId, {
                type: "blocked",
                message: evaluation.reason,
            });

            await recordActivity({
                userId: task.userId,
                agentId: agent._id,
                parentTaskId: task.parentTaskId || null,
                taskId: task._id,
                eventType: "task.blocked",
                status: "blocked",
                severity: "warning",
                description: `Task "${task.title}" blocked: no usable web search results retrieved`,
                metadata: {
                    durationMs,
                    providersTried: evaluation.telemetry.providersTried,
                    failedQueries: evaluation.telemetry.failedQueries,
                },
            });

            if (!task.parentTaskId && user.preferences?.notifyOnFailure !== false) {
                await createNotification({
                    userId: task.userId,
                    title: `Research Blocked: ${task.title}`,
                    message: evaluation.reason.slice(0, 220),
                    category: "task",
                    relatedTaskId: task._id,
                    actionUrl: `/tasks/${task._id}`,
                });
            }

            return task;
        }

        const resolvedMarkdown =
            evaluation.finalResult ||
            `Completed ${currentStep} execution step${currentStep === 1 ? "" : "s"} for objective: ${task.objective}`;

        const completedPlan = executionPlan.map((p) => ({ ...p, status: "completed" }));

        task = await transitionTask(task, STATES.COMPLETED, {
            executionPlan: completedPlan,
            currentStep,
            progress: 100,
            finalResult: resolvedMarkdown,
            generatedFiles,
            browserActivity,
            sourceReferences,
            searchTelemetry: evaluation.telemetry.searchAttempted ? evaluation.telemetry : null,
            pendingApprovalId: null,
            completedAt,
            durationMs,
        });

        await appendTaskLog(task._id, task.userId, {
            type: "completed",
            message: evaluation.partial
                ? `Task completed with partial research limitations in ${Math.round(durationMs / 1000)}s.`
                : `Task completed in ${Math.round(durationMs / 1000)}s.`,
        });

        await recordActivity({
            userId: task.userId,
            agentId: agent._id,
            parentTaskId: task.parentTaskId || null,
            taskId: task._id,
            eventType: "task.completed",
            status: "completed",
            severity: "success",
            description: `Completed task "${task.title}"`,
            metadata: { durationMs, filesGenerated: generatedFiles.length, sourcesFound: sourceReferences.length },
        });

        if (!task.parentTaskId && user.preferences?.notifyOnCompletion !== false) {
            await createNotification({
                userId: task.userId,
                title: `Task Completed: ${task.title}`,
                message: `${agent.name} finished executing your objective.`,
                category: "task",
                relatedTaskId: task._id,
                actionUrl: `/tasks/${task._id}`,
            });
        }

        if (agent.memoryConfig?.enabled !== false && agent.memoryConfig?.autoExtract !== false) {
            await createOrDeduplicateMemory({
                userId: task.userId,
                agentId: agent._id,
                category: "episodic",
                content: `Completed task "${task.title}": ${resolvedMarkdown.slice(0, 260).replace(/\s+/g, " ")}`,
                importance: 0.6,
                confidence: 0.9,
                source: "task_execution",
                sourceId: task._id,
            }).catch(() => {});

            await extractAndStoreMemories({
                userId: task.userId,
                agentId: agent._id,
                text: `${task.objective}\n${task.description}`,
                source: "task",
                sourceId: task._id,
                minImportance: user.preferences?.minMemoryImportance ?? 0.4,
            }).catch(() => {});
        }

        return task;
    } catch (err) {
        const latest = await repos.tasks.findById(task._id);
        const currentStatus = latest?.status || STATES.RUNNING;
        const durationMs = Math.max(1, Date.now() - startedAtMs);

        if (currentStatus !== STATES.CANCELLED && currentStatus !== STATES.PAUSED) {
            await repos.tasks.updateOne(
                { _id: task._id },
                {
                    $set: {
                        status: STATES.FAILED,
                        error: err.message || "Task execution failed.",
                        completedAt: new Date().toISOString(),
                        durationMs,
                    },
                }
            );
            const failedTask = await repos.tasks.findById(task._id);
            emitToUser(task.userId, "task:updated", failedTask);
            await appendTaskLog(task._id, task.userId, {
                type: "failed",
                message: err.message || "Task execution failed.",
            });
            await recordActivity({
                userId: task.userId,
                agentId: agent._id,
                parentTaskId: task.parentTaskId || null,
                taskId: task._id,
                eventType: "task.failed",
                status: "failed",
                severity: "error",
                description: `Task "${task.title}" failed: ${err.message}`,
            });
            if (!task.parentTaskId && user.preferences?.notifyOnFailure !== false) {
                await createNotification({
                    userId: task.userId,
                    title: `Task Failed: ${task.title}`,
                    message: err.message || "An error occurred during execution.",
                    category: "task",
                    relatedTaskId: task._id,
                    actionUrl: `/tasks/${task._id}`,
                });
            }
            return failedTask;
        }
        return latest;
    } finally {
        clearTimeout(timeoutId);
        runningAbortControllers.delete(String(task._id));
        await releaseTaskLease(task._id);
    }
}

export async function executeTask(taskId) {
    const task = await repos.tasks.findById(taskId);
    if (!task) return null;
    if (task.orchestrationMode === "multi_agent") {
        return executeMultiAgentParentTask(taskId, executeSingleTask);
    }
    return executeSingleTask(taskId);
}

export async function executeChatTurn({
    user,
    agent,
    conversation,
    userText,
    attachmentIds = [],
    onEvent = null,
}) {
    const attachments = [];
    const attachmentContextParts = [];
    for (const fileId of (attachmentIds || []).slice(0, 5)) {
        const found = await readUserFileContent(user._id, fileId).catch(() => null);
        if (found) {
            attachments.push({
                fileId: String(found.record._id),
                name: found.record.originalName,
                format: found.record.format,
                size: found.record.size,
                downloadUrl: `/api/v1/files/${found.record._id}/download`,
            });
            attachmentContextParts.push(
                `[Attached File: ${found.record.originalName}]\n${truncateText(found.content, 2000)}`
            );
        }
    }

    const userMsg = await repos.messages.create({
        conversationId: String(conversation._id),
        userId: String(user._id),
        agentId: String(agent._id),
        role: "user",
        content: userText,
        attachments,
    });

    const history = await repos.messages.find(
        { conversationId: String(conversation._id) },
        { sort: { createdAt: 1 }, limit: 24 }
    );

    const memories = agent.memoryConfig?.enabled !== false
        ? await retrieveRelevantMemories({
              userId: user._id,
              agentId: agent._id,
              query: userText,
              limit: agent.memoryConfig?.maxContextMemories || 8,
          })
        : [];

    const availableTools = toolRegistry.getToolsForAgent({ agent, user });
    const modelDeclarations = toolRegistry.toModelDeclarations(availableTools);
    const systemInstruction = buildAgentSystemPrompt({ agent, memories, mode: "chat" });

    const modelMessages = history.map((m, idx) => {
        const isCurrentUser = idx === history.length - 1 && m.role === "user" && attachmentContextParts.length > 0;
        return {
            role: m.role === "assistant" ? "assistant" : "user",
            content: isCurrentUser
                ? `${m.content}\n\n${attachmentContextParts.join("\n\n")}`
                : m.content,
        };
    });

    const toolCallLog = [];
    const generatedFiles = [];
    const sourceReferences = [];
    const searchRuns = [];
    const limitations = [];
    const queryCache = new Map();
    let consecutiveSearchFailures = 0;
    let lastToolError = "";
    let tokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    let finalText = "";
    let pendingApproval = null;

    for (let step = 0; step < 5; step++) {
        onEvent?.("status", { step: step + 1, message: "Thinking..." });
        const res = await generateCompletion({
            userId: user._id,
            provider: agent.modelConfig?.provider || user.preferences?.defaultProvider || "auto",
            model: agent.modelConfig?.model || user.preferences?.defaultModel,
            systemInstruction,
            messages: modelMessages,
            tools: modelDeclarations,
        });

        tokenUsage.inputTokens += res.tokenUsage?.inputTokens || 0;
        tokenUsage.outputTokens += res.tokenUsage?.outputTokens || 0;
        tokenUsage.totalTokens += res.tokenUsage?.totalTokens || 0;

        if (!res.toolCalls || res.toolCalls.length === 0) {
            finalText = res.text || "";
            break;
        }

        modelMessages.push({ role: "assistant", content: res.text || "", toolCalls: res.toolCalls });

        for (const tc of res.toolCalls) {
            const tool = toolRegistry.get(tc.name);
            const perm = resolveToolPermission({ tool, agent, user });

            if (perm.decision === PERMISSION.DENY) {
                toolCallLog.push({ toolName: tc.name, summary: `Denied: ${perm.reason}` });
                modelMessages.push({ role: "tool", toolCallId: tc.id, toolName: tc.name, content: `Denied: ${perm.reason}` });
                onEvent?.("tool", { toolName: tc.name, status: "denied", summary: perm.reason });
                continue;
            }

            if (perm.decision === PERMISSION.APPROVAL_REQUIRED) {
                const bgTask = await repos.tasks.create({
                    userId: String(user._id),
                    agentId: String(agent._id),
                    conversationId: String(conversation._id),
                    triggerSource: "chat",
                    title: `${tc.name} (from chat)`,
                    objective: userText,
                    description: userText,
                    status: STATES.WAITING_APPROVAL,
                    currentStep: 1,
                    executionLogs: [
                        {
                            type: "approval_requested",
                            toolName: tc.name,
                            message: `Requested human approval for "${tc.name}" from chat.`,
                            timestamp: new Date().toISOString(),
                        },
                    ],
                });

                const approval = await repos.approvals.create({
                    userId: String(user._id),
                    taskId: String(bgTask._id),
                    agentId: String(agent._id),
                    stepNumber: 1,
                    toolName: tc.name,
                    requestedAction: `${agent.name} wants to run "${tc.name}"`,
                    args: tc.args || {},
                    reason: perm.reason,
                    status: "pending",
                    expiresAt: new Date(Date.now() + env.approvalTtlMs).toISOString(),
                });

                await saveTaskCheckpoint(bgTask._id, {
                    currentStep: 1,
                    messages: modelMessages,
                    idempotencyKeys: [],
                    pendingToolCall: {
                        ...tc,
                        stepNumber: 1,
                        idempotencyKey: sha256(`${bgTask._id}:1:${tc.name}:${JSON.stringify(tc.args || {})}`),
                        approvalId: approval._id,
                    },
                });
                await repos.tasks.updateOne({ _id: bgTask._id }, { $set: { pendingApprovalId: approval._id } });

                pendingApproval = approval;
                emitToUser(user._id, "approval:created", approval);
                await createNotification({
                    userId: user._id,
                    title: `Approval Required: ${tc.name}`,
                    message: `${agent.name} needs confirmation to run ${tc.name}.`,
                    category: "approval",
                    relatedTaskId: bgTask._id,
                    relatedApprovalId: approval._id,
                    actionUrl: `/tasks/${bgTask._id}`,
                });

                toolCallLog.push({ toolName: tc.name, summary: `Awaiting approval (ID: ${approval._id})` });
                finalText = `I have prepared **${tc.name}** and queued it for your approval before executing any external changes. Review and approve or reject it below.`;
                break;
            }

            onEvent?.("tool", { toolName: tc.name, status: "running", summary: `Running ${tc.name}...` });
            try {
                const toolRes = await toolRegistry.executeTool({
                    name: tc.name,
                    args: tc.args,
                    context: {
                        userId: String(user._id),
                        agentId: String(agent._id),
                        agentName: agent.name,
                        conversationId: String(conversation._id),
                        queryCache,
                        sourceReferences,
                        recordGeneratedFile: (f) => generatedFiles.push(f),
                        recordSourceReference: (ref) => {
                            const validUrl = validateResultUrl(ref?.url);
                            if (!validUrl) return;
                            const canonical = canonicalizeUrlForDedup(validUrl);
                            if (!sourceReferences.some((r) => canonicalizeUrlForDedup(r?.url) === canonical)) {
                                sourceReferences.push({ ...ref, url: validUrl });
                            }
                        },
                        recordSearchRun: (run) => {
                            searchRuns.push(run);
                            if (run.ok && run.resultCount > 0) consecutiveSearchFailures = 0;
                            else consecutiveSearchFailures += 1;
                        },
                        recordLimitation: (note) => {
                            if (note && !limitations.includes(note)) limitations.push(note);
                        },
                        recordExecutionEvent: (ev) => {
                            onEvent?.("tool", { toolName: tc.name, status: ev.type, summary: ev.message });
                        },
                    },
                });
                toolCallLog.push({ toolName: tc.name, summary: toolRes.summary });
                modelMessages.push({ role: "tool", toolCallId: tc.id, toolName: tc.name, content: toolRes.output });
                onEvent?.("tool", { toolName: tc.name, status: "completed", summary: toolRes.summary });
            } catch (toolErr) {
                lastToolError = toolErr.message;
                toolCallLog.push({ toolName: tc.name, summary: `Error: ${toolErr.message}` });
                modelMessages.push({ role: "tool", toolCallId: tc.id, toolName: tc.name, content: `Error: ${toolErr.message}` });
                onEvent?.("tool", { toolName: tc.name, status: "failed", summary: toolErr.message });
            }
        }

        if (pendingApproval || (consecutiveSearchFailures >= 3 && sourceReferences.length === 0)) break;
    }

    const chatEvaluation = evaluateResearchCompletion({
        task: { title: userText.slice(0, 120), objective: userText },
        searchRuns,
        sourceReferences,
        limitations,
        finalMarkdown: finalText,
    });

    let resolvedChatText = finalText;
    if (!chatEvaluation.allowed) {
        resolvedChatText = chatEvaluation.finalResult;
    } else if (chatEvaluation.partial && chatEvaluation.finalResult) {
        resolvedChatText = chatEvaluation.finalResult;
    } else if (!resolvedChatText) {
        resolvedChatText = lastToolError
            ? `I could not complete your request because a required tool failed: ${lastToolError}`
            : "I could not generate a complete response for this request. Please retry or provide more detail.";
    }

    if (onEvent && resolvedChatText) {
        const words = resolvedChatText.split(/(\s+)/);
        let chunk = "";
        for (const w of words) {
            chunk += w;
            if (chunk.length >= 24) {
                onEvent("chunk", { delta: chunk });
                chunk = "";
            }
        }
        if (chunk) onEvent("chunk", { delta: chunk });
    }

    const assistantMsg = await repos.messages.create({
        conversationId: String(conversation._id),
        userId: String(user._id),
        agentId: String(agent._id),
        role: "assistant",
        content: resolvedChatText,
        toolCalls: toolCallLog,
        generatedFiles,
        approvalId: pendingApproval?._id || null,
        memoryRefs: memories.map((m) => String(m._id)),
        tokenUsage,
    });

    await repos.conversations.updateOne(
        { _id: String(conversation._id) },
        { $set: { updatedAt: new Date().toISOString() } }
    );

    if (agent.memoryConfig?.enabled !== false && agent.memoryConfig?.autoExtract !== false) {
        await extractAndStoreMemories({
            userId: user._id,
            agentId: agent._id,
            text: userText,
            source: "conversation",
            sourceId: conversation._id,
            minImportance: user.preferences?.minMemoryImportance ?? 0.4,
        }).catch(() => {});
    }

    await recordActivity({
        userId: user._id,
        agentId: agent._id,
        eventType: "conversation.message",
        status: "completed",
        description: `Conversation turn completed with ${agent.name}`,
        metadata: { conversationId: conversation._id, toolsUsed: toolCallLog.length, attachments: attachments.length },
    });

    return {
        userMessage: userMsg,
        assistantMessage: assistantMsg,
        approval: pendingApproval,
        memoriesUsed: memories.map((m) => ({ _id: m._id, category: m.category, content: m.content })),
    };
}
