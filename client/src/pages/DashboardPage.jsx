import { useState, useEffect, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
    Bot,
    CheckCircle2,
    Loader2,
    XCircle,
    Plus,
    Play,
    ArrowRight,
    MessageSquare,
    Sparkles,
    Activity,
    ShieldAlert,
    CalendarClock,
    Bell,
    Check,
    X,
} from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Select, Textarea } from "../components/ui/Input.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { BotAvatar, formatDate } from "../utils/botIcons.jsx";
import { api } from "../services/api.js";
import { useSocket } from "../context/SocketContext.jsx";

export function DashboardPage() {
    const navigate = useNavigate();
    const { subscribe, refreshCounters } = useSocket();
    const [data, setData] = useState(null);
    const [bots, setBots] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    // Quick task state
    const [selectedBotId, setSelectedBotId] = useState("");
    const [quickPrompt, setQuickPrompt] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [decidingId, setDecidingId] = useState("");

    const loadDashboard = useCallback(async () => {
        try {
            const { data: dashRes } = await api.get("/dashboard");
            setData(dashRes);
            const activeBots = dashRes.activeBots || [];
            setBots(activeBots);
            setSelectedBotId((curr) => (curr && activeBots.some((b) => b._id === curr) ? curr : activeBots[0]?._id || ""));
            setError("");
        } catch (err) {
            setError(err.message || "Failed to load dashboard.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadDashboard();
    }, [loadDashboard]);

    useEffect(() => {
        const unsubs = [
            subscribe("task:updated", () => loadDashboard()),
            subscribe("approval:created", () => loadDashboard()),
            subscribe("approval:resolved", () => loadDashboard()),
            subscribe("notification:created", () => loadDashboard()),
        ];
        return () => unsubs.forEach((fn) => fn());
    }, [subscribe, loadDashboard]);

    const handleQuickTask = async (e) => {
        e.preventDefault();
        if (!selectedBotId) {
            toast.error("Please select or create an agent first.");
            return;
        }
        if (!quickPrompt.trim()) {
            toast.error("Please enter task instructions.");
            return;
        }
        setSubmitting(true);
        try {
            const { data: res } = await api.post("/tasks", {
                agentId: selectedBotId,
                objective: quickPrompt.trim(),
                description: quickPrompt.trim(),
            });
            setQuickPrompt("");
            toast.success("Background task started!");
            navigate(`/tasks/${res.task._id}`);
        } catch (err) {
            toast.error(err.message || "Failed to start task.");
        } finally {
            setSubmitting(false);
        }
    };

    const handleApprovalDecision = async (approvalId, decision) => {
        setDecidingId(approvalId);
        try {
            await api.post(`/approvals/${approvalId}/${decision}`, {});
            toast.success(decision === "approve" ? "Action approved — resuming task" : "Action rejected");
            await Promise.all([loadDashboard(), refreshCounters()]);
        } catch (err) {
            toast.error(err.message || "Failed to submit decision.");
        } finally {
            setDecidingId("");
        }
    };

    if (loading) {
        return (
            <AppLayout title="Dashboard" subtitle="Overview of your agents, background tasks, and automation.">
                <LoadingState message="Loading workspace..." />
            </AppLayout>
        );
    }

    const stats = data?.stats || {
        totalBots: 0,
        tasksCompleted: 0,
        tasksRunning: 0,
        failedTasks: 0,
        pendingApprovals: 0,
        activeSchedules: 0,
    };

    const overviewCards = [
        {
            label: "Active Agents",
            value: stats.totalBots,
            icon: Bot,
            color: "text-zinc-200 bg-zinc-800/80 border border-zinc-700/80",
        },
        {
            label: "Tasks Completed",
            value: stats.tasksCompleted,
            icon: CheckCircle2,
            color: "text-zinc-200 bg-zinc-800/80 border border-zinc-700/80",
        },
        {
            label: "Tasks Running",
            value: stats.tasksRunning,
            icon: Loader2,
            color: "text-zinc-200 bg-zinc-800/80 border border-zinc-700/80",
        },
        {
            label: "Pending Approvals",
            value: stats.pendingApprovals || 0,
            icon: stats.pendingApprovals > 0 ? ShieldAlert : XCircle,
            color: stats.pendingApprovals > 0
                ? "text-amber-300 bg-amber-500/15 border border-amber-500/30"
                : "text-zinc-200 bg-zinc-800/80 border border-zinc-700/80",
        },
    ];

    return (
        <AppLayout
            title="Dashboard"
            subtitle="Your work. Your agents. Always-on autonomous execution."
            actions={
                <div className="flex items-center gap-2">
                    <Link to="/bots/new" className="hidden sm:inline-flex">
                        <Button variant="outline" size="sm">
                            <Plus className="size-3.5" />
                            Create Agent
                        </Button>
                    </Link>
                    <Link to="/tasks?new=1">
                        <Button size="sm">
                            <Play className="size-3.5" />
                            Create Task
                        </Button>
                    </Link>
                </div>
            }
        >
            {error && <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-400">{error}</div>}

            {/* Overview Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                {overviewCards.map((card) => {
                    const Icon = card.icon;
                    return (
                        <Card key={card.label}>
                            <div className="flex items-center justify-between">
                                <div className="pr-9 sm:pr-12 min-w-0">
                                    <p className="text-xs sm:text-sm text-zinc-400 leading-snug">{card.label}</p>
                                    <p className="text-2xl font-heading font-medium text-zinc-100 mt-1">{card.value}</p>
                                </div>
                                <div className="absolute top-0 right-0">
                                    <div className={`size-10 xl:size-15 rounded-bl-xl rounded-tr-[14px] flex items-center justify-center ${card.color}`}>
                                        <Icon className={`size-5 xl:size-6.5 ${card.label === "Tasks Running" && card.value > 0 ? "animate-spin" : ""}`} strokeWidth={1.5} />
                                    </div>
                                </div>
                            </div>
                        </Card>
                    );
                })}
            </div>

            {/* Pending Approvals Banner */}
            {data?.pendingApprovals?.length > 0 && (
                <Card className="mb-6 border-amber-500/30 bg-amber-950/15">
                    <CardHeader
                        title="Pending Human Approvals"
                        description="Review and confirm agent actions before external changes are executed."
                    />
                    <div className="mt-4 space-y-2.5">
                        {data.pendingApprovals.map((app) => (
                            <div key={app._id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl bg-zinc-950/70 border border-zinc-800">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                        <ShieldAlert className="size-4 text-amber-400 shrink-0" />
                                        <p className="text-sm font-medium text-zinc-100 truncate">{app.requestedAction}</p>
                                    </div>
                                    <p className="text-xs text-zinc-400 mt-0.5 truncate">
                                        Tool: <span className="text-zinc-200 font-mono">{app.toolName}</span> · {app.reason}
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <Link to={`/tasks/${app.taskId}`}>
                                        <Button variant="ghost" size="sm">Inspect</Button>
                                    </Link>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={decidingId === app._id}
                                        onClick={() => handleApprovalDecision(app._id, "reject")}
                                    >
                                        <X className="size-3.5" />
                                        Reject
                                    </Button>
                                    <Button
                                        size="sm"
                                        loading={decidingId === app._id}
                                        onClick={() => handleApprovalDecision(app._id, "approve")}
                                    >
                                        <Check className="size-3.5" />
                                        Approve
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                </Card>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Quick Task & Recent Tasks */}
                <div className="lg:col-span-2 space-y-6">
                    <Card>
                        <CardHeader title="Quick Task" description="Assign an autonomous background objective to any active agent." />
                        {bots.length === 0 ? (
                            <div className="mt-4">
                                <EmptyState
                                    icon={Sparkles}
                                    title="Create your first agent to run tasks"
                                    description="Start from a pre-configured template like Research Bot or build a custom agent in two steps."
                                    action={
                                        <Link to="/bots/new">
                                            <Button size="sm">
                                                <Plus className="size-3.5" />
                                                Create Agent
                                            </Button>
                                        </Link>
                                    }
                                />
                            </div>
                        ) : (
                            <form onSubmit={handleQuickTask} className="mt-4 space-y-3">
                                <Select label="Assign to Agent" value={selectedBotId} onChange={(e) => setSelectedBotId(e.target.value)}>
                                    {bots.map((b) => (
                                        <option key={b._id} value={b._id}>
                                            {b.name}
                                        </option>
                                    ))}
                                </Select>
                                <Textarea
                                    label="Task Objective & Instructions"
                                    rows={3}
                                    placeholder="e.g. Research the top 5 open-source vector databases, compare their features, and generate a downloadable CSV report."
                                    value={quickPrompt}
                                    onChange={(e) => setQuickPrompt(e.target.value)}
                                />
                                <div className="flex justify-end">
                                    <Button type="submit" loading={submitting}>
                                        <Play className="size-3.5" />
                                        Run Task
                                    </Button>
                                </div>
                            </form>
                        )}
                    </Card>

                    <Card>
                        <CardHeader
                            title="Recent Tasks"
                            description="Latest autonomous runs across your workspace."
                            action={
                                <Link to="/tasks" className="text-[13px] text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1">
                                    View all <ArrowRight className="size-3" />
                                </Link>
                            }
                        />
                        <div className="mt-4">
                            {!data?.recentTasks?.length ? (
                                <EmptyState icon={Activity} title="No tasks run yet" description="Your completed, running, and approval-gated tasks will appear here." />
                            ) : (
                                <div className="divide-y divide-zinc-800">
                                    {data.recentTasks.map((task) => (
                                        <Link
                                            key={task._id}
                                            to={`/tasks/${task._id}`}
                                            className="flex items-center justify-between gap-4 py-3 hover:bg-zinc-800/60 -mx-2 px-2 rounded-xl transition-colors"
                                        >
                                            <div className="min-w-0">
                                                <p className="text-[13px] text-zinc-100 truncate">{task.title}</p>
                                                <p className="text-xs text-zinc-400 mt-0.5">
                                                    {task.botId?.name || "Agent"} · {formatDate(task.createdAt)}
                                                </p>
                                            </div>
                                            <StatusBadge status={task.status} />
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </div>
                    </Card>
                </div>

                {/* Right Column: My Agents, Schedules, Notifications */}
                <div className="space-y-6">
                    <Card>
                        <CardHeader
                            title="My Agents"
                            description="Persistent agents ready for chat or background work."
                            action={
                                <Link to="/bots" className="text-[13px] text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1">
                                    Manage <ArrowRight className="size-3" />
                                </Link>
                            }
                        />
                        <div className="mt-4 space-y-2.5">
                            {!data?.recentBots?.length ? (
                                <p className="text-xs text-zinc-400 py-4 text-center">No agents created yet.</p>
                            ) : (
                                data.recentBots.map((bot) => (
                                    <Link
                                        to={`/bots/${bot._id}/chat`}
                                        key={bot._id}
                                        className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-zinc-800 bg-zinc-950/60 hover:bg-zinc-800/60 transition-colors"
                                    >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            <BotAvatar name={bot.avatar} className="size-8" />
                                            <div className="min-w-0">
                                                <p className="text-sm text-zinc-100 truncate">{bot.name}</p>
                                                <p className="text-[11px] text-zinc-500 capitalize">{bot.status || "active"}</p>
                                            </div>
                                        </div>
                                        <span className="p-1.5 text-zinc-400 hover:text-zinc-100 rounded-lg" title="Chat with agent">
                                            <MessageSquare className="size-3.5" />
                                        </span>
                                    </Link>
                                ))
                            )}
                        </div>
                    </Card>

                    <Card>
                        <CardHeader
                            title="Upcoming Schedules"
                            description="Automated recurring and one-time wake-ups."
                            action={
                                <Link to="/schedules" className="text-[13px] text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1">
                                    Manage <ArrowRight className="size-3" />
                                </Link>
                            }
                        />
                        <div className="mt-4 space-y-2.5">
                            {!data?.upcomingSchedules?.length ? (
                                <p className="text-xs text-zinc-500 py-3 text-center">No active schedules.</p>
                            ) : (
                                data.upcomingSchedules.map((sch) => (
                                    <div key={sch._id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-950/60 border border-zinc-800">
                                        <div className="min-w-0">
                                            <p className="text-xs font-medium text-zinc-100 truncate">{sch.name}</p>
                                            <p className="text-[11px] text-zinc-400 mt-0.5 flex items-center gap-1">
                                                <CalendarClock className="size-3" />
                                                Next: {formatDate(sch.nextRunAt)}
                                            </p>
                                        </div>
                                        <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">{sch.scheduleType}</span>
                                    </div>
                                ))
                            )}
                        </div>
                    </Card>

                    <Card>
                        <CardHeader
                            title="Recent Notifications"
                            action={
                                <Link to="/notifications" className="text-[13px] text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1">
                                    Inbox <ArrowRight className="size-3" />
                                </Link>
                            }
                        />
                        <div className="mt-4 space-y-2">
                            {!data?.recentNotifications?.length ? (
                                <p className="text-xs text-zinc-500 py-3 text-center">No notifications yet.</p>
                            ) : (
                                data.recentNotifications.map((n) => (
                                    <Link
                                        key={n._id}
                                        to={n.actionUrl || "/notifications"}
                                        className="block p-2.5 rounded-xl bg-zinc-950/60 border border-zinc-800 hover:bg-zinc-800/60 transition-colors"
                                    >
                                        <div className="flex items-center gap-1.5">
                                            <Bell className={`size-3 shrink-0 ${n.read ? "text-zinc-500" : "text-blue-400"}`} />
                                            <p className="text-xs font-medium text-zinc-100 truncate">{n.title}</p>
                                        </div>
                                        <p className="text-[11px] text-zinc-400 mt-0.5 line-clamp-2">{n.message}</p>
                                    </Link>
                                ))
                            )}
                        </div>
                    </Card>
                </div>
            </div>
        </AppLayout>
    );
}
