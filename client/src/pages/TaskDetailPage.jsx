import { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
    ArrowLeft,
    Ban,
    RotateCcw,
    Download,
    CheckCircle2,
    XCircle,
    Loader2,
    Wrench,
    Globe,
    FileText,
    Clock,
    PauseCircle,
    PlayCircle,
    ShieldAlert,
    Check,
    X,
    Users,
    ArrowRightLeft,
    ExternalLink,
    Search,
    AlertTriangle,
    Sparkles,
    RefreshCw,
} from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { Modal } from "../components/ui/Modal.jsx";
import { Select, Input } from "../components/ui/Input.jsx";
import { Markdown } from "../components/ui/Markdown.jsx";
import { BotAvatar, formatBytes, formatDate, formatDuration } from "../utils/botIcons.jsx";
import { api, downloadAuthenticatedFile } from "../services/api.js";
import { useSocket } from "../context/SocketContext.jsx";

function safeExternalUrl(raw) {
    try {
        const parsed = new URL(String(raw || ""));
        return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "";
    } catch {
        return "";
    }
}

export function TaskDetailPage() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { subscribe, refreshCounters } = useSocket();
    const [task, setTask] = useState(null);
    const [agents, setAgents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [acting, setActing] = useState(false);

    // Reassign modal
    const [reassignTarget, setReassignTarget] = useState(null);
    const [reassignAgentId, setReassignAgentId] = useState("");
    const [reassignReason, setReassignReason] = useState("");
    const [reassigning, setReassigning] = useState(false);

    const fetchTask = useCallback(async () => {
        try {
            const { data } = await api.get(`/tasks/${id}`);
            setTask(data.task);
        } catch (err) {
            toast.error(err.message || "Task not found.");
            navigate("/tasks");
        } finally {
            setLoading(false);
        }
    }, [id, navigate]);

    useEffect(() => {
        fetchTask();
        api.get("/agents?status=active")
            .then(({ data }) => setAgents(data.agents || []))
            .catch(() => {});
    }, [fetchTask]);

    useEffect(() => {
        const unsubs = [
            subscribe("task:updated", (updated) => {
                if (updated?._id === id || updated?.parentTaskId === id) fetchTask();
            }),
            subscribe("task:step", (payload) => {
                if (payload?.taskId === id) fetchTask();
            }),
            subscribe("approval:created", (app) => {
                if (app?.taskId === id) fetchTask();
            }),
            subscribe("approval:resolved", (app) => {
                if (app?.taskId === id) fetchTask();
            }),
        ];
        return () => unsubs.forEach((fn) => fn());
    }, [subscribe, id, fetchTask]);

    const handleTaskAction = async (action, msg) => {
        setActing(true);
        try {
            await api.post(`/tasks/${id}/${action}`);
            toast.success(msg);
            await fetchTask();
        } catch (err) {
            toast.error(err.message || `Failed to ${action} task.`);
        } finally {
            setActing(false);
        }
    };

    const handleApprovalDecision = async (approvalId, decision) => {
        setActing(true);
        try {
            await api.post(`/approvals/${approvalId}/${decision}`, {});
            toast.success(decision === "approve" ? "Action approved — resuming execution" : "Action rejected");
            await Promise.all([fetchTask(), refreshCounters()]);
        } catch (err) {
            toast.error(err.message || "Failed to process approval.");
        } finally {
            setActing(false);
        }
    };

    const openReassign = (targetTask) => {
        setReassignTarget(targetTask);
        setReassignAgentId(targetTask.agentId || agents[0]?._id || "");
        setReassignReason("");
    };

    const handleReassignSubmit = async (e) => {
        e.preventDefault();
        if (!reassignTarget || !reassignAgentId) return;
        setReassigning(true);
        try {
            await api.patch(`/tasks/${reassignTarget._id}/reassign`, {
                agentId: reassignAgentId,
                reason: reassignReason.trim(),
            });
            setReassignTarget(null);
            toast.success("Task reassigned");
            fetchTask();
        } catch (err) {
            toast.error(err.message || "Failed to reassign task.");
        } finally {
            setReassigning(false);
        }
    };

    if (loading || !task) {
        return (
            <AppLayout title="Task Details">
                <LoadingState message="Loading task details..." />
            </AppLayout>
        );
    }

    const latestLog = task.executionLogs?.[task.executionLogs.length - 1];
    const isRunning = ["queued", "planning", "running"].includes(task.status);
    const pendingApproval = (task.approvals || []).find((a) => a.status === "pending");
    const progressPct = typeof task.progress === "number" ? task.progress : task.status === "completed" ? 100 : 0;

    return (
        <AppLayout
            title={task.title}
            subtitle={`Assigned to ${task.botId?.name || "Agent"} · Created ${formatDate(task.createdAt)}`}
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    <Link to={task.parentTaskId ? `/tasks/${task.parentTaskId}` : "/tasks"}>
                        <Button variant="outline" size="sm">
                            <ArrowLeft className="size-3.5" />
                            {task.parentTaskId ? "Parent Objective" : "Back"}
                        </Button>
                    </Link>
                    {agents.length > 0 && (
                        <Button variant="outline" size="sm" onClick={() => openReassign(task)}>
                            <ArrowRightLeft className="size-3.5" />
                            Reassign
                        </Button>
                    )}
                    {isRunning && (
                        <>
                            <Button variant="outline" size="sm" onClick={() => handleTaskAction("pause", "Task paused")} loading={acting}>
                                <PauseCircle className="size-3.5" />
                                Pause
                            </Button>
                            <Button variant="danger" size="sm" onClick={() => handleTaskAction("cancel", "Task cancelled")} loading={acting}>
                                <Ban className="size-3.5" />
                                Cancel
                            </Button>
                        </>
                    )}
                    {task.status === "paused" && (
                        <Button size="sm" onClick={() => handleTaskAction("resume", "Task resumed")} loading={acting}>
                            <PlayCircle className="size-3.5" />
                            Resume
                        </Button>
                    )}
                    {["blocked", "failed", "cancelled"].includes(task.status) && (
                        <Button size="sm" onClick={() => handleTaskAction("retry", "Task restarted")} loading={acting}>
                            <RotateCcw className="size-3.5" />
                            Retry
                        </Button>
                    )}
                </div>
            }
        >
            <div className="space-y-6">
                {/* Progress Bar */}
                <div className="p-4 rounded-2xl bg-zinc-900 border border-zinc-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-200 flex items-center gap-2">
                            {isRunning && <Loader2 className="size-3.5 text-blue-400 animate-spin" />}
                            {task.orchestrationMode === "multi_agent" ? "Multi-Agent Coordination Progress" : "Execution Progress"}
                        </span>
                        <div className="flex items-center gap-2">
                            <span className="text-zinc-400">{progressPct}%</span>
                            <StatusBadge status={task.status} />
                        </div>
                    </div>
                    <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                        <div
                            className={`h-full transition-all duration-300 ${
                                task.status === "failed"
                                    ? "bg-rose-500"
                                    : task.status === "blocked"
                                    ? "bg-amber-500"
                                    : task.status === "completed"
                                    ? "bg-emerald-500"
                                    : "bg-blue-500"
                            }`}
                            style={{ width: `${Math.max(4, progressPct)}%` }}
                        />
                    </div>
                    {latestLog?.message && <p className="text-xs text-zinc-400 truncate">{latestLog.message}</p>}
                </div>

                {/* Pending Human Approval Banner */}
                {pendingApproval && (
                    <div className="p-4 rounded-2xl bg-amber-950/25 border border-amber-500/35 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-start gap-3">
                                <ShieldAlert className="size-5 text-amber-400 shrink-0 mt-0.5" />
                                <div>
                                    <p className="text-sm font-medium text-amber-100">Human Approval Required</p>
                                    <p className="text-xs text-amber-200/80 mt-0.5">
                                        {pendingApproval.requestedAction} — <span className="font-mono">{pendingApproval.toolName}</span>
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <Button variant="outline" size="sm" onClick={() => handleApprovalDecision(pendingApproval._id, "reject")} disabled={acting}>
                                    <X className="size-3.5" />
                                    Reject
                                </Button>
                                <Button size="sm" onClick={() => handleApprovalDecision(pendingApproval._id, "approve")} loading={acting}>
                                    <Check className="size-3.5" />
                                    Approve &amp; Resume
                                </Button>
                            </div>
                        </div>
                        {pendingApproval.args && Object.keys(pendingApproval.args).length > 0 && (
                            <pre className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-300 overflow-x-auto">
                                {JSON.stringify(pendingApproval.args, null, 2)}
                            </pre>
                        )}
                    </div>
                )}

                {task.status === "blocked" && (
                    <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                            <AlertTriangle className="size-5 text-amber-400 shrink-0 mt-0.5" />
                            <div>
                                <p className="text-xs font-semibold text-amber-200">Research Task Blocked — No Usable Sources Retrieved</p>
                                <p className="text-xs text-amber-200/85 mt-1 leading-relaxed">
                                    {task.error || "Web search returned zero usable results across all configured providers. Configure a search provider API key on the server and retry."}
                                </p>
                            </div>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => handleTaskAction("retry", "Task restarted")} loading={acting} className="shrink-0">
                            <RotateCcw className="size-3.5" />
                            Retry Search
                        </Button>
                    </div>
                )}

                {task.status === "completed" && task.searchTelemetry?.limitationNote && (
                    <div className="p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/25 flex items-start gap-3">
                        <AlertTriangle className="size-4 text-blue-300 shrink-0 mt-0.5" />
                        <div>
                            <p className="text-xs font-semibold text-blue-200">Research Notes &amp; Fallback Disclosure</p>
                            <p className="text-xs text-blue-200/80 mt-0.5 leading-relaxed">{task.searchTelemetry.limitationNote}</p>
                        </div>
                    </div>
                )}

                {task.status === "failed" && task.error && (
                    <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-start gap-3">
                        <XCircle className="size-5 text-rose-400 shrink-0 mt-0.5" />
                        <div>
                            <p className="text-xs font-semibold text-rose-200">Task Failed</p>
                            <p className="text-xs text-rose-300 mt-0.5">{task.error}</p>
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 space-y-6">
                        {/* Coordinated Subtasks */}
                        {task.subtasks?.length > 0 && (
                            <Card>
                                <CardHeader
                                    title="Coordinated Agent Subtasks"
                                    description="Each subtask executes with scoped permissions and shares summarized results downstream."
                                />
                                <div className="mt-4 space-y-2.5">
                                    {task.subtasks.map((sub, idx) => (
                                        <div key={sub._id} className="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                            <div className="min-w-0 space-y-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-[11px] font-mono text-zinc-500">#{idx + 1}</span>
                                                    <Link to={`/tasks/${sub._id}`} className="text-xs font-semibold text-zinc-100 hover:underline truncate">
                                                        {sub.title}
                                                    </Link>
                                                </div>
                                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                                                    <span className="inline-flex items-center gap-1">
                                                        <BotAvatar name={sub.botId?.avatar} className="size-3.5" />
                                                        {sub.botId?.name || "Agent"}
                                                    </span>
                                                    {sub.dependsOn?.length > 0 && (
                                                        <span>· {sub.dependsOn.length} dependency</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                <StatusBadge status={sub.status} />
                                                <Button variant="outline" size="sm" onClick={() => openReassign(sub)}>
                                                    Reassign
                                                </Button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        )}

                        {task.finalResult && (
                            <Card>
                                <CardHeader
                                    title={task.status === "blocked" ? "Research Diagnostics" : "Completed Result"}
                                    description={
                                        task.status === "blocked"
                                            ? "Summary of why web research could not be completed."
                                            : "Delivered output from the autonomous agent."
                                    }
                                />
                                <div className="mt-4 p-4 rounded-xl overflow-hidden">
                                    <Markdown content={task.finalResult} />
                                </div>
                            </Card>
                        )}

                        {task.searchTelemetry?.runs?.length > 0 && (
                            <Card>
                                <CardHeader
                                    title="Web Search & Provider Telemetry"
                                    description="Selected search providers, executed queries, fallback transitions, and retrieval counts."
                                />
                                <div className="mt-4 space-y-4">
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                                        <div className="p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800">
                                            <p className="text-[11px] text-zinc-500">Selected Provider(s)</p>
                                            <p className="font-medium text-zinc-100 mt-0.5 truncate">
                                                {task.searchTelemetry.selectedProviders?.length
                                                    ? task.searchTelemetry.selectedProviders.join(", ")
                                                    : "None succeeded"}
                                            </p>
                                        </div>
                                        <div className="p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800">
                                            <p className="text-[11px] text-zinc-500">Queries Executed</p>
                                            <p className="font-medium text-zinc-100 mt-0.5">
                                                {task.searchTelemetry.successfulQueries}/{task.searchTelemetry.totalQueries} succeeded
                                            </p>
                                        </div>
                                        <div className="p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800">
                                            <p className="text-[11px] text-zinc-500">Verified Sources</p>
                                            <p className="font-medium text-zinc-100 mt-0.5">{task.searchTelemetry.sourcesRetrieved || 0}</p>
                                        </div>
                                        <div className="p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800">
                                            <p className="text-[11px] text-zinc-500">Fallback Chain</p>
                                            <p className="font-medium text-zinc-100 mt-0.5">
                                                {task.searchTelemetry.fallbackUsed ? "Fallback triggered" : "Primary only"}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="space-y-2">
                                        {task.searchTelemetry.runs.map((run, idx) => {
                                            const failedAttempts = (run.attempts || []).filter((a) => a.status === "failed");
                                            return (
                                                <div
                                                    key={idx}
                                                    className="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800 text-xs space-y-1.5"
                                                >
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <Search className="size-3.5 text-blue-400 shrink-0" />
                                                            <span className="font-medium text-zinc-100 truncate">"{run.query}"</span>
                                                        </div>
                                                        <div className="flex items-center gap-2 shrink-0 text-[11px]">
                                                            {run.providerName || run.provider ? (
                                                                <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-200 border border-zinc-700">
                                                                    {run.providerName || run.provider}
                                                                    {run.fallbackUsed ? " (fallback)" : ""}
                                                                </span>
                                                            ) : null}
                                                            <span
                                                                className={`px-2 py-0.5 rounded-md border ${
                                                                    run.ok
                                                                        ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                                                                        : "bg-rose-500/10 text-rose-300 border-rose-500/25"
                                                                }`}
                                                            >
                                                                {run.ok ? `${run.resultCount} result${run.resultCount === 1 ? "" : "s"}` : "0 results / failed"}
                                                            </span>
                                                            {run.durationMs > 0 && <span className="text-zinc-500">{formatDuration(run.durationMs)}</span>}
                                                        </div>
                                                    </div>

                                                    {failedAttempts.length > 0 && (
                                                        <div className="pt-1 space-y-1">
                                                            {failedAttempts.map((att, aIdx) => (
                                                                <p key={aIdx} className="text-[11px] text-amber-300/90 flex items-start gap-1.5">
                                                                    <AlertTriangle className="size-3 shrink-0 mt-0.5" />
                                                                    <span>
                                                                        {att.providerName || att.provider} attempt #{att.attempt} failed ({att.code}
                                                                        {att.httpStatus ? ` ${att.httpStatus}` : ""}): {att.error}
                                                                    </span>
                                                                </p>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </Card>
                        )}

                        {task.generatedFiles?.length > 0 && (
                            <Card>
                                <CardHeader title="Generated Reports & Files" description="Private files created during this task." />
                                <div className="mt-4 space-y-2">
                                    {task.generatedFiles.map((file) => (
                                        <div key={file.fileId} className="p-3 rounded-xl border border-zinc-800 bg-zinc-950/60 flex items-center justify-between gap-3">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <FileText className="size-4 text-zinc-400 shrink-0" />
                                                <div className="min-w-0">
                                                    <p className="text-xs font-semibold text-zinc-100 truncate">{file.name}</p>
                                                    <p className="text-[11px] text-zinc-400 uppercase">
                                                        {file.format} · {formatBytes(file.size)}
                                                    </p>
                                                </div>
                                            </div>
                                            <Button variant="outline" size="sm" onClick={() => downloadAuthenticatedFile(file.fileId, file.name)}>
                                                <Download className="size-3.5" />
                                                Download
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        )}

                        {task.sourceReferences?.length > 0 && (
                            <Card>
                                <CardHeader title="Verified Source References" description="Clickable public URLs retrieved during web research and browsing." />
                                <div className="mt-4 space-y-2">
                                    {task.sourceReferences.map((src, idx) => {
                                        const href = safeExternalUrl(src.url);
                                        if (!href) return null;
                                        return (
                                            <a
                                                key={idx}
                                                href={href}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800 hover:border-zinc-700 flex items-start justify-between gap-3 text-xs transition"
                                            >
                                                <div className="min-w-0 space-y-1">
                                                    <p className="font-medium text-zinc-100 truncate">{src.title || href}</p>
                                                    <p className="text-[11px] text-blue-300 truncate">{href}</p>
                                                    {src.snippet && (
                                                        <p className="text-[11px] text-zinc-400 line-clamp-2">{src.snippet}</p>
                                                    )}
                                                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-500">
                                                        {src.source && <span>{src.source}</span>}
                                                        {src.provider && <span>· via {src.provider}</span>}
                                                        {src.publishedDate && <span>· {src.publishedDate.slice(0, 10)}</span>}
                                                    </div>
                                                </div>
                                                <ExternalLink className="size-3.5 text-zinc-400 shrink-0 mt-0.5" />
                                            </a>
                                        );
                                    })}
                                </div>
                            </Card>
                        )}

                        {task.steps?.length > 0 && (
                            <Card>
                                <CardHeader title="Step-by-Step Tool Execution" description="Persisted tool inputs, outputs, and durations." />
                                <div className="mt-4 space-y-2.5">
                                    {task.steps.map((st) => (
                                        <div key={st._id || st.stepNumber} className="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800 text-xs space-y-1.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-medium text-zinc-100">
                                                    Step {st.stepNumber}: <span className="font-mono text-blue-300">{st.toolName}</span>
                                                </span>
                                                <div className="flex items-center gap-2">
                                                    {st.durationMs > 0 && <span className="text-zinc-500">{formatDuration(st.durationMs)}</span>}
                                                    <StatusBadge status={st.status} />
                                                </div>
                                            </div>
                                            <p className="text-zinc-400">{st.description}</p>
                                            {st.error && <p className="text-rose-400">{st.error}</p>}
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        )}

                        <Card>
                            <CardHeader title="Execution Timeline" description="Real-time log of search events, provider fallbacks, page extractions, and outputs." />
                            <div className="mt-4 space-y-3">
                                {(task.executionLogs || []).map((log, idx) => (
                                    <div key={idx} className="flex items-start gap-3 text-xs">
                                        <div className="mt-0.5 shrink-0">
                                            {["completed", "approval_granted", "search_completed", "results_retrieved"].includes(log.type) ? (
                                                <CheckCircle2 className="size-4 text-emerald-400" />
                                            ) : ["failed", "tool_error", "search_failed"].includes(log.type) ? (
                                                <XCircle className="size-4 text-rose-400" />
                                            ) : ["blocked", "approval_requested"].includes(log.type) ? (
                                                <AlertTriangle className="size-4 text-amber-400" />
                                            ) : log.type === "fallback_selected" ? (
                                                <RefreshCw className="size-4 text-amber-400" />
                                            ) : ["search_started", "provider_selected"].includes(log.type) ? (
                                                <Search className="size-4 text-blue-400" />
                                            ) : ["page_extraction_started", "page_extraction_completed"].includes(log.type) ? (
                                                <Globe className="size-4 text-cyan-400" />
                                            ) : log.type === "research_analysis_started" ? (
                                                <Sparkles className="size-4 text-indigo-400" />
                                            ) : log.type === "report_generated" ? (
                                                <FileText className="size-4 text-emerald-400" />
                                            ) : log.toolName ? (
                                                <Wrench className="size-4 text-zinc-400" />
                                            ) : (
                                                <Clock className="size-4 text-zinc-500" />
                                            )}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="font-medium text-zinc-200">{log.message}</p>
                                                <span className="text-[11px] text-zinc-500 shrink-0">{new Date(log.timestamp).toLocaleTimeString()}</span>
                                            </div>
                                            {log.details && (
                                                <pre className="mt-1 p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 overflow-x-auto max-h-32">
                                                    {log.details}
                                                </pre>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </Card>

                        {task.browserActivity?.length > 0 && (
                            <Card>
                                <CardHeader title="Web & Browser Activity" description="Public web pages visited and extracted." />
                                <div className="mt-4 space-y-3">
                                    {task.browserActivity.map((act, idx) => (
                                        <div key={idx} className="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800/80 text-xs space-y-1.5">
                                            <div className="flex items-center justify-between">
                                                <span className="font-medium text-zinc-100 inline-flex items-center gap-1.5">
                                                    <Globe className="size-3.5 text-zinc-400" />
                                                    {act.action}
                                                </span>
                                                <span className="text-[11px] text-zinc-500">{new Date(act.timestamp).toLocaleTimeString()}</span>
                                            </div>
                                            {act.url && <p className="text-zinc-400 truncate">{act.url}</p>}
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        )}
                    </div>

                    <div className="space-y-6">
                        <Card>
                            <CardHeader title="Task Summary" />
                            <div className="mt-4 space-y-3 text-xs">
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Status</span>
                                    <StatusBadge status={task.status} />
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Mode</span>
                                    <span className="text-zinc-200 inline-flex items-center gap-1 capitalize">
                                        {task.orchestrationMode === "multi_agent" && <Users className="size-3 text-blue-400" />}
                                        {task.orchestrationMode === "multi_agent" ? "Multi-Agent" : "Single Agent"}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Assigned Agent</span>
                                    <span className="font-medium text-zinc-100 inline-flex items-center gap-1.5">
                                        <BotAvatar name={task.botId?.avatar} className="size-3.5" />
                                        {task.botId?.name || "Agent"}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Priority</span>
                                    <span className="text-zinc-300 capitalize">{task.priority || "normal"}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Trigger Source</span>
                                    <span className="text-zinc-300 capitalize">{task.triggerSource || "manual"}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Started</span>
                                    <span className="text-zinc-300">{formatDate(task.startedAt)}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Completed</span>
                                    <span className="text-zinc-300">{formatDate(task.completedAt)}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Duration</span>
                                    <span className="text-zinc-300">{formatDuration(task.durationMs)}</span>
                                </div>
                                <div className="pt-2 border-t border-zinc-800">
                                    <Link to={`/activity?taskId=${task._id}`} className="text-blue-300 hover:underline text-xs">
                                        View Task Activity Logs →
                                    </Link>
                                </div>
                            </div>
                        </Card>

                        <Card>
                            <CardHeader title="Objective & Instructions" />
                            <p className="mt-3 text-xs text-zinc-300 whitespace-pre-wrap leading-relaxed">{task.description || task.objective}</p>
                        </Card>
                    </div>
                </div>
            </div>

            {/* Reassign Modal */}
            <Modal
                open={Boolean(reassignTarget)}
                onClose={() => setReassignTarget(null)}
                title="Reassign Task to Another Agent"
                description={reassignTarget ? `Select the new owner for "${reassignTarget.title}".` : ""}
            >
                <form onSubmit={handleReassignSubmit} className="space-y-4">
                    <Select label="New Assigned Agent *" value={reassignAgentId} onChange={(e) => setReassignAgentId(e.target.value)}>
                        {agents.map((a) => (
                            <option key={a._id} value={a._id}>
                                {a.name}
                            </option>
                        ))}
                    </Select>
                    <Input
                        label="Reason (Optional)"
                        placeholder="e.g. Handing off to specialized research agent"
                        value={reassignReason}
                        onChange={(e) => setReassignReason(e.target.value)}
                    />
                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setReassignTarget(null)} disabled={reassigning}>
                            Cancel
                        </Button>
                        <Button type="submit" loading={reassigning}>
                            Confirm Reassignment
                        </Button>
                    </div>
                </form>
            </Modal>
        </AppLayout>
    );
}
