import { env } from "../config/env.js";
import { repos } from "../db/repositories.js";
import { STATES } from "./stateMachine.js";
import { createNotification, recordActivity } from "../modules/activity/activityService.js";
import { emitToUser } from "../sockets/socketServer.js";

const MAX_PARALLEL_SUBTASKS = 2;

export function detectDependencyCycle(subtasks = []) {
    const graph = new Map();
    for (const s of subtasks) {
        graph.set(String(s._id), (s.dependsOn || []).map(String));
    }

    const visiting = new Set();
    const visited = new Set();

    function dfs(node) {
        if (visiting.has(node)) return true;
        if (visited.has(node)) return false;
        visiting.add(node);
        for (const dep of graph.get(node) || []) {
            if (graph.has(dep) && dfs(dep)) return true;
        }
        visiting.delete(node);
        visited.add(node);
        return false;
    }

    for (const id of graph.keys()) {
        if (dfs(id)) return true;
    }
    return false;
}

function selectBestAgentForRole(agents, roleHint = "") {
    if (!agents.length) return null;
    const lower = String(roleHint || "").toLowerCase();
    const scored = agents.map((a) => {
        let score = 0;
        const text = `${a.name} ${a.description} ${a.instructions}`.toLowerCase();
        if (lower.includes("research") || lower.includes("search") || lower.includes("web")) {
            if (a.enabledTools?.webSearch) score += 3;
            if (a.enabledTools?.browserAutomation) score += 2;
            if (text.includes("research") || text.includes("analyst")) score += 3;
        }
        if (lower.includes("report") || lower.includes("write") || lower.includes("synth")) {
            if (a.enabledTools?.reportGeneration) score += 3;
            if (text.includes("writer") || text.includes("report") || text.includes("analyst")) score += 3;
        }
        if (lower.includes("image") || lower.includes("visual") || lower.includes("design")) {
            if (a.enabledTools?.imageGeneration) score += 4;
            if (text.includes("design") || text.includes("visual") || text.includes("creative")) score += 3;
        }
        return { agent: a, score };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored[0]?.agent || agents[0];
}

export async function createSubtasksForParent({ userId, parentTask, explicitSubtasks = [] }) {
    const activeAgents = await repos.agents.find({ userId: String(userId), deletedAt: null, status: "active" });
    if (activeAgents.length === 0) {
        throw new Error("No active agents available to coordinate subtasks.");
    }
    const agentMap = new Map(activeAgents.map((a) => [String(a._id), a]));

    const specs = Array.isArray(explicitSubtasks) && explicitSubtasks.length > 0
        ? explicitSubtasks.slice(0, env.maxSubtasksPerParent)
        : [
              {
                  key: "research",
                  title: `Gather insights for: ${parentTask.title}`.slice(0, 120),
                  objective: `Research and gather structured findings relevant to the parent objective: ${parentTask.objective}`,
                  agentId: String(selectBestAgentForRole(activeAgents, "research")._id),
                  dependsOnKeys: [],
              },
              {
                  key: "synthesis",
                  title: `Synthesize deliverable for: ${parentTask.title}`.slice(0, 120),
                  objective: `Using the upstream findings, synthesize an actionable deliverable for: ${parentTask.objective}`,
                  agentId: String(
                      (
                          activeAgents.find((a) => String(a._id) !== String(selectBestAgentForRole(activeAgents, "research")._id)) ||
                          selectBestAgentForRole(activeAgents, "report")
                      )._id
                  ),
                  dependsOnKeys: ["research"],
              },
          ];

    // Pre-validate spec-level graph (catches forward-reference cycles before touching DB)
    const specNodes = specs.map((spec, idx) => {
        const key = String(spec.key || idx);
        const deps = [
            ...(Array.isArray(spec.dependsOn) ? spec.dependsOn.map(String) : []),
            ...(Array.isArray(spec.dependsOnKeys) ? spec.dependsOnKeys.map(String) : []),
        ];
        return { _id: key, dependsOn: deps };
    });
    if (detectDependencyCycle(specNodes)) {
        throw new Error("Circular dependency detected between subtasks. Execution aborted to prevent loops.");
    }

    const keyToTaskId = new Map();
    const createdSubtasks = [];

    // Pass 1: validate agents and create subtasks
    for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        const targetAgent = spec.agentId ? agentMap.get(String(spec.agentId)) : selectBestAgentForRole(activeAgents, spec.title);
        if (!targetAgent) {
            for (const s of createdSubtasks) {
                await repos.tasks.deleteOne({ _id: s._id, userId: String(userId) });
            }
            throw new Error(`Assigned agent for subtask #${i + 1} was not found or is paused.`);
        }

        const sub = await repos.tasks.create({
            userId: String(userId),
            agentId: String(targetAgent._id),
            parentTaskId: String(parentTask._id),
            dependsOn: [],
            orchestrationMode: "single",
            delegationDepth: Number(parentTask.delegationDepth || 0) + 1,
            progress: 0,
            triggerSource: "coordinator",
            title: String(spec.title || `Subtask ${i + 1}`).slice(0, 200),
            objective: String(spec.objective || spec.title || parentTask.objective).slice(0, 4000),
            description: String(spec.description || spec.objective || "").slice(0, 4000),
            priority: spec.priority || parentTask.priority || "normal",
            status: STATES.QUEUED,
            executionLogs: [
                {
                    type: "queued",
                    message: `Subtask assigned to ${targetAgent.name} under parent objective "${parentTask.title}".`,
                    timestamp: new Date().toISOString(),
                },
            ],
        });

        keyToTaskId.set(String(spec.key || i), String(sub._id));
        createdSubtasks.push({ sub, spec, targetAgent });
    }

    // Pass 2: resolve all dependsOn and dependsOnKeys (supports any ordering)
    const resolvedSubtasks = [];
    for (const { sub, spec, targetAgent } of createdSubtasks) {
        const resolvedSet = new Set();
        if (Array.isArray(spec.dependsOn)) {
            for (const dep of spec.dependsOn) {
                const resolved = keyToTaskId.get(String(dep)) || String(dep);
                if (resolved !== String(sub._id)) resolvedSet.add(resolved);
            }
        }
        if (Array.isArray(spec.dependsOnKeys)) {
            for (const depKey of spec.dependsOnKeys) {
                const resolved = keyToTaskId.get(String(depKey));
                if (resolved && resolved !== String(sub._id)) resolvedSet.add(resolved);
            }
        }
        const resolvedDependsOn = [...resolvedSet];
        const updated = resolvedDependsOn.length
            ? await repos.tasks.updateOne(
                  { _id: String(sub._id), userId: String(userId) },
                  { $set: { dependsOn: resolvedDependsOn } }
              )
            : sub;
        resolvedSubtasks.push(updated);

        await recordActivity({
            userId,
            agentId: targetAgent._id,
            parentTaskId: parentTask._id,
            taskId: sub._id,
            eventType: "subtask.assigned",
            status: "pending",
            description: `Assigned subtask "${sub.title}" to ${targetAgent.name}`,
            metadata: { dependsOn: resolvedDependsOn },
        });
    }

    if (detectDependencyCycle(resolvedSubtasks)) {
        for (const s of resolvedSubtasks) {
            await repos.tasks.deleteOne({ _id: s._id, userId: String(userId) });
        }
        throw new Error("Circular dependency detected between subtasks. Execution aborted to prevent loops.");
    }

    const subtaskIds = resolvedSubtasks.map((s) => String(s._id));
    await repos.tasks.updateOne(
        { _id: String(parentTask._id), userId: String(userId) },
        { $set: { subtaskIds, orchestrationMode: "multi_agent" } }
    );

    return resolvedSubtasks;
}

export async function executeMultiAgentParentTask(parentTaskId, executeSingleTask) {
    let parent = await repos.tasks.findById(parentTaskId);
    if (!parent) return null;

    if ([STATES.COMPLETED, STATES.CANCELLED, STATES.PAUSED].includes(parent.status)) {
        return parent;
    }

    if (Number(parent.delegationDepth || 0) > env.maxDelegationDepth) {
        return repos.tasks.updateOne(
            { _id: parent._id },
            {
                $set: {
                    status: STATES.FAILED,
                    error: `Maximum agent delegation depth (${env.maxDelegationDepth}) exceeded.`,
                    completedAt: new Date().toISOString(),
                },
            }
        );
    }

    const startedAtMs = Date.now();
    const startedAtIso = parent.startedAt || new Date(startedAtMs).toISOString();

    parent = await repos.tasks.updateOne(
        { _id: parent._id },
        {
            $set: { status: STATES.PLANNING, startedAt: startedAtIso, progress: 5, error: "" },
            $push: {
                executionLogs: {
                    type: "planning",
                    message: "Multi-agent coordinator initializing subtask graph...",
                    timestamp: new Date().toISOString(),
                },
            },
        }
    );
    emitToUser(parent.userId, "task:updated", parent);

    let subtasks = await repos.tasks.find(
        { userId: parent.userId, parentTaskId: String(parent._id) },
        { sort: { createdAt: 1 } }
    );

    if (subtasks.length === 0) {
        subtasks = await createSubtasksForParent({ userId: parent.userId, parentTask: parent });
    }

    if (detectDependencyCycle(subtasks)) {
        const failed = await repos.tasks.updateOne(
            { _id: parent._id },
            {
                $set: {
                    status: STATES.FAILED,
                    error: "Circular dependency detected in subtasks.",
                    completedAt: new Date().toISOString(),
                },
            }
        );
        emitToUser(parent.userId, "task:updated", failed);
        return failed;
    }

    const executionPlan = subtasks.map((s, idx) => ({
        step: idx + 1,
        title: s.title,
        subtaskId: s._id,
        agentId: s.agentId,
        status: s.status,
    }));

    parent = await repos.tasks.updateOne(
        { _id: parent._id },
        {
            $set: {
                status: STATES.RUNNING,
                executionPlan,
                subtaskIds: subtasks.map((s) => String(s._id)),
                progress: 10,
            },
        }
    );
    emitToUser(parent.userId, "task:updated", parent);

    await recordActivity({
        userId: parent.userId,
        agentId: parent.agentId,
        parentTaskId: parent._id,
        taskId: parent._id,
        eventType: "coordination.started",
        status: "running",
        description: `Coordinating ${subtasks.length} subtasks across assigned agents for "${parent.title}"`,
    });

    const total = subtasks.length;
    const completedOutputs = new Map();
    const collectedFiles = [];
    const collectedSources = [];
    let guardIterations = 0;
    const maxIterations = total * 4 + 4;

    while (guardIterations < maxIterations) {
        guardIterations += 1;

        const latestParent = await repos.tasks.findById(parent._id);
        if (!latestParent || latestParent.status === STATES.CANCELLED || latestParent.status === STATES.PAUSED) {
            return latestParent;
        }

        const currentSubtasks = await repos.tasks.find(
            { userId: parent.userId, parentTaskId: String(parent._id) },
            { sort: { createdAt: 1 } }
        );

        const byId = new Map(currentSubtasks.map((s) => [String(s._id), s]));

        // Populate completedOutputs for any already-completed subtasks
        for (const s of currentSubtasks) {
            if (s.status === STATES.COMPLETED) {
                completedOutputs.set(String(s._id), {
                    title: s.title,
                    agentId: s.agentId,
                    result: s.finalResult || "",
                });
            }
        }

        const pending = currentSubtasks.filter((s) => [STATES.QUEUED, STATES.PLANNING, STATES.IDLE].includes(s.status));
        if (pending.length === 0) break;

        // Fail any subtask whose dependency failed or was cancelled
        let markedBlocked = false;
        for (const s of pending) {
            const deps = (s.dependsOn || []).map(String);
            const failedDep = deps.find((dId) => {
                const depTask = byId.get(dId);
                return depTask && [STATES.FAILED, STATES.CANCELLED].includes(depTask.status);
            });
            if (failedDep) {
                await repos.tasks.updateOne(
                    { _id: s._id },
                    {
                        $set: {
                            status: STATES.FAILED,
                            error: `Blocked because dependency subtask ${failedDep} did not complete.`,
                            completedAt: new Date().toISOString(),
                        },
                    }
                );
                markedBlocked = true;
            }
        }
        if (markedBlocked) continue;

        // Find runnable subtasks whose dependencies are all completed
        const runnable = pending.filter((s) =>
            (s.dependsOn || []).every((depId) => byId.get(String(depId))?.status === STATES.COMPLETED)
        );

        if (runnable.length === 0) {
            // Remaining subtasks are waiting on an approval or running task
            const anyWaitingApproval = currentSubtasks.some((s) => s.status === STATES.WAITING_APPROVAL);
            if (anyWaitingApproval) {
                const waiting = await repos.tasks.updateOne(
                    { _id: parent._id },
                    { $set: { status: STATES.WAITING_APPROVAL } }
                );
                emitToUser(parent.userId, "task:updated", waiting);
                return waiting;
            }
            break;
        }

        // Bounded concurrency batch
        const batch = runnable.slice(0, MAX_PARALLEL_SUBTASKS);
        await Promise.all(
            batch.map(async (sub) => {
                // Share ONLY summarized upstream results (never private agent instructions/permissions/credentials)
                const upstreamLines = (sub.dependsOn || [])
                    .map((depId) => completedOutputs.get(String(depId)))
                    .filter(Boolean)
                    .map((u) => `### Upstream Subtask: ${u.title}\n${String(u.result).slice(0, 2000)}`);

                if (upstreamLines.length > 0) {
                    await repos.tasks.updateOne(
                        { _id: sub._id },
                        { $set: { sharedContext: upstreamLines.join("\n\n") } }
                    );
                }

                const result = await executeSingleTask(sub._id);
                if (result?.generatedFiles?.length) {
                    collectedFiles.push(...result.generatedFiles);
                }
                if (result?.sourceReferences?.length) {
                    collectedSources.push(...result.sourceReferences);
                }
            })
        );

        const refreshed = await repos.tasks.find(
            { userId: parent.userId, parentTaskId: String(parent._id) },
            { sort: { createdAt: 1 } }
        );
        const doneCount = refreshed.filter((s) => [STATES.COMPLETED, STATES.FAILED, STATES.CANCELLED].includes(s.status)).length;
        const progress = Math.min(95, Math.round(10 + (doneCount / Math.max(1, total)) * 85));

        const updatedPlan = refreshed.map((s, idx) => ({
            step: idx + 1,
            title: s.title,
            subtaskId: s._id,
            agentId: s.agentId,
            status: s.status,
        }));

        const updatedParent = await repos.tasks.updateOne(
            { _id: parent._id },
            {
                $set: { progress, executionPlan: updatedPlan, generatedFiles: collectedFiles, sourceReferences: collectedSources },
                $push: {
                    executionLogs: {
                        type: "coordination",
                        message: `Completed ${doneCount}/${total} subtasks (${progress}%).`,
                        timestamp: new Date().toISOString(),
                    },
                },
            }
        );
        emitToUser(parent.userId, "task:updated", updatedParent);
    }

    const finalSubtasks = await repos.tasks.find(
        { userId: parent.userId, parentTaskId: String(parent._id) },
        { sort: { createdAt: 1 } }
    );
    const agents = await repos.agents.find({ userId: parent.userId });
    const agentNameMap = new Map(agents.map((a) => [String(a._id), a.name]));

    const succeeded = finalSubtasks.filter((s) => s.status === STATES.COMPLETED);
    const failed = finalSubtasks.filter((s) => s.status === STATES.FAILED);
    const durationMs = Math.max(1, Date.now() - startedAtMs);

    const synthesizedSections = finalSubtasks.map((s, i) => {
        const agentName = agentNameMap.get(String(s.agentId)) || "Agent";
        const body =
            s.status === STATES.COMPLETED
                ? s.finalResult || "Completed."
                : `Status: ${s.status}${s.error ? ` — ${s.error}` : ""}`;
        return `## ${i + 1}. ${s.title} (${agentName})\n\n${body}`;
    });

    const finalMarkdown = [
        `# Coordinated Objective Summary: ${parent.title}`,
        `> Completed ${succeeded.length}/${finalSubtasks.length} subtasks${failed.length ? ` (${failed.length} failed)` : ""}.`,
        "",
        ...synthesizedSections,
    ].join("\n\n");

    const finalStatus = succeeded.length === 0 && failed.length > 0 ? STATES.FAILED : STATES.COMPLETED;
    const finalParent = await repos.tasks.updateOne(
        { _id: parent._id },
        {
            $set: {
                status: finalStatus,
                progress: 100,
                finalResult: finalMarkdown,
                error: finalStatus === STATES.FAILED ? "All coordinated subtasks failed." : "",
                generatedFiles: collectedFiles,
                sourceReferences: collectedSources,
                completedAt: new Date().toISOString(),
                durationMs,
                executionPlan: finalSubtasks.map((s, idx) => ({
                    step: idx + 1,
                    title: s.title,
                    subtaskId: s._id,
                    agentId: s.agentId,
                    status: s.status,
                })),
            },
            $push: {
                executionLogs: {
                    type: finalStatus === STATES.COMPLETED ? "completed" : "failed",
                    message: `Multi-agent coordination finished (${succeeded.length}/${finalSubtasks.length} succeeded).`,
                    timestamp: new Date().toISOString(),
                },
            },
        }
    );

    emitToUser(parent.userId, "task:updated", finalParent);
    await recordActivity({
        userId: parent.userId,
        agentId: parent.agentId,
        parentTaskId: parent._id,
        taskId: parent._id,
        eventType: finalStatus === STATES.COMPLETED ? "coordination.completed" : "coordination.failed",
        status: finalStatus === STATES.COMPLETED ? "completed" : "failed",
        severity: finalStatus === STATES.COMPLETED ? "success" : "error",
        description: `Coordinated objective "${parent.title}" finished (${succeeded.length}/${finalSubtasks.length} subtasks succeeded)`,
    });

    await createNotification({
        userId: parent.userId,
        title: `Coordinated Task ${finalStatus === STATES.COMPLETED ? "Completed" : "Failed"}: ${parent.title}`,
        message: `${succeeded.length}/${finalSubtasks.length} agent subtasks completed.`,
        category: "task",
        relatedTaskId: parent._id,
        actionUrl: `/tasks/${parent._id}`,
    });

    return finalParent;
}
