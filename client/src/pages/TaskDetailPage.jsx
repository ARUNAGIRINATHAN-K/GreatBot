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
} from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { Markdown } from "../components/ui/Markdown.jsx";
import { BotAvatar, formatBytes, formatDate, formatDuration } from "../utils/botIcons.jsx";
import { api, downloadAuthenticatedFile } from "../services/api.js";
import { useSocket } from "../context/SocketContext.jsx";

export function TaskDetailPage() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { subscribe, refreshCounters } = useSocket();
    const [task, setTask] = useState(null);
    const [loading, setLoading] = useState(true);
    const [acting, setActing] = useState(false);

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
    }, [fetchTask]);

    useEffect(() => {
        const unsubs = [
            subscribe("task:updated", (updated) => {
                if (updated?._id === id) fetchTask();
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

    return (
        <AppLayout
            title={task.title}
            subtitle={`Assigned to ${task.botId?.name || "Agent"} · Created ${formatDate(task.createdAt)}`}
            actions={
                <div className="flex items-center gap-2">
                    <Link to="/tasks">
                        <Button variant="outline" size="sm">
                            <ArrowLeft className="size-3.5" />
                            Back
                        </Button>
                    </Link>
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
                    {["failed", "cancelled"].includes(task.status) && (
                        <Button size="sm" onClick={() => handleTaskAction("retry", "Task restarted")} loading={acting}>
                            <RotateCcw className="size-3.5" />
                            Retry
                        </Button>
                    )}
                </div>
            }
        >
            <div className="space-y-6">
                {/* Live Progress Banner */}
                {isRunning && (
                    <div className="relative overflow-hidden p-4 rounded-[14px] border border-blue-500/30 bg-linear-to-br from-blue-950/50 via-zinc-900 to-blue-950/40 flex items-center gap-3">
                        <div className="relative z-10 flex items-center gap-3 w-full">
                            <div className="size-10 flex items-center justify-center shrink-0">
                                <Loader2 className="size-5 text-blue-400 animate-spin" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium text-blue-200">Autonomous Background Execution in Progress</p>
                                <p className="text-xs text-blue-400 truncate mt-0.5">{latestLog?.message || "Starting agent runtime..."}</p>
                            </div>
                            <StatusBadge status={task.status} />
                        </div>
                    </div>
                )}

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

                {/* Error Banner */}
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
                        {task.finalResult && (
                            <Card>
                                <CardHeader title="Completed Result" description="Delivered output from the autonomous agent." />
                                <div className="mt-4 p-4 rounded-xl overflow-hidden">
                                    <Markdown content={task.finalResult} />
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
                            <CardHeader title="Execution Timeline" description="Real-time log of planning, tool calls, checkpoints, and outputs." />
                            <div className="mt-4 space-y-3">
                                {(task.executionLogs || []).map((log, idx) => (
                                    <div key={idx} className="flex items-start gap-3 text-xs">
                                        <div className="mt-0.5 shrink-0">
                                            {log.type === "completed" || log.type === "approval_granted" ? (
                                                <CheckCircle2 className="size-4 text-emerald-400" />
                                            ) : log.type === "failed" || log.type === "tool_error" ? (
                                                <XCircle className="size-4 text-rose-400" />
                                            ) : log.type === "approval_requested" ? (
                                                <ShieldAlert className="size-4 text-amber-400" />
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
                                    <span className="text-zinc-400">Assigned Agent</span>
                                    <span className="font-medium text-zinc-100 inline-flex items-center gap-1.5">
                                        <BotAvatar name={task.botId?.avatar} className="size-3.5" />
                                        {task.botId?.name || "Agent"}
                                    </span>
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
                                <div className="flex items-center justify-between">
                                    <span className="text-zinc-400">Checkpoint Saved</span>
                                    <span className="text-zinc-300">{task.checkpoint?.savedAt ? formatDate(task.checkpoint.savedAt) : "—"}</span>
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
        </AppLayout>
    );
}
