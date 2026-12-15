import { useState, useEffect, useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
    Plus,
    ListChecks,
    Play,
    RotateCcw,
    Ban,
    Trash2,
    ExternalLink,
    PauseCircle,
    PlayCircle,
    Users,
    X,
} from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Button } from "../components/ui/Button.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { Table } from "../components/ui/Table.jsx";
import { Modal, ConfirmDialog } from "../components/ui/Modal.jsx";
import { Input, Select, Textarea } from "../components/ui/Input.jsx";
import { BotAvatar, formatDate, formatDuration } from "../utils/botIcons.jsx";
import { api } from "../services/api.js";
import { useSocket } from "../context/SocketContext.jsx";

const FILTERS = [
    { key: "all", label: "All" },
    { key: "running", label: "Running" },
    { key: "waiting_approval", label: "Needs Approval" },
    { key: "paused", label: "Paused" },
    { key: "completed", label: "Completed" },
    { key: "blocked", label: "Blocked" },
    { key: "failed", label: "Failed" },
];

export function TasksPage() {
    const navigate = useNavigate();
    const { subscribe } = useSocket();
    const [searchParams, setSearchParams] = useSearchParams();
    const [tasks, setTasks] = useState([]);
    const [bots, setBots] = useState([]);
    const [filter, setFilter] = useState("all");
    const [loading, setLoading] = useState(true);

    // Create modal
    const [showCreate, setShowCreate] = useState(searchParams.get("new") === "1");
    const [orchestrationMode, setOrchestrationMode] = useState("single");
    const [botId, setBotId] = useState(searchParams.get("botId") || "");
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [priority, setPriority] = useState("normal");
    const [subtasksDraft, setSubtasksDraft] = useState([]);
    const [creating, setCreating] = useState(false);

    // Delete confirm
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);

    const loadTasks = useCallback(async (statusFilter) => {
        try {
            const { data } = await api.get(`/tasks?status=${encodeURIComponent(statusFilter)}`);
            setTasks(data.tasks || []);
        } catch (err) {
            toast.error(err.message || "Failed to load tasks.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadTasks(filter);
    }, [filter, loadTasks]);

    useEffect(() => {
        api.get("/agents?status=active")
            .then(({ data }) => {
                const active = data.agents || [];
                setBots(active);
                setBotId((curr) => curr || (active.length > 0 ? active[0]._id : ""));
            })
            .catch(() => {});
    }, []);

    useEffect(() => {
        return subscribe("task:updated", () => loadTasks(filter));
    }, [subscribe, loadTasks, filter]);

    useEffect(() => {
        if (searchParams.get("new") === "1") {
            setShowCreate(true);
            if (searchParams.get("botId")) setBotId(searchParams.get("botId"));
        }
    }, [searchParams]);

    const closeCreate = () => {
        setShowCreate(false);
        if (searchParams.has("new") || searchParams.has("botId")) {
            setSearchParams({});
        }
    };

    const addSubtaskRow = () => {
        const nextIdx = subtasksDraft.length;
        const defaultAgent = bots[nextIdx % Math.max(1, bots.length)]?._id || botId;
        setSubtasksDraft((prev) => [
            ...prev,
            {
                key: `sub_${Date.now()}_${nextIdx}`,
                title: "",
                objective: "",
                agentId: defaultAgent,
                dependsOnKey: prev.length > 0 ? prev[prev.length - 1].key : "",
            },
        ]);
    };

    const updateSubtaskRow = (index, field, value) => {
        setSubtasksDraft((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)));
    };

    const removeSubtaskRow = (index) => {
        setSubtasksDraft((prev) => prev.filter((_, idx) => idx !== index));
    };

    const handleCreateTask = async (e) => {
        e.preventDefault();
        if (!botId) {
            toast.error("Please select an active agent.");
            return;
        }
        if (!description.trim()) {
            toast.error("Please enter task instructions.");
            return;
        }
        setCreating(true);
        try {
            const payload = {
                agentId: botId,
                title: title.trim() || undefined,
                objective: description.trim(),
                description: description.trim(),
                priority,
                orchestrationMode,
            };

            if (orchestrationMode === "multi_agent" && subtasksDraft.length > 0) {
                payload.subtasks = subtasksDraft
                    .filter((s) => s.title.trim())
                    .map((s) => ({
                        key: s.key,
                        title: s.title.trim(),
                        objective: (s.objective || s.title).trim(),
                        agentId: s.agentId || botId,
                        dependsOnKeys: s.dependsOnKey ? [s.dependsOnKey] : [],
                    }));
            }

            const { data } = await api.post("/tasks", payload);
            setTitle("");
            setDescription("");
            setSubtasksDraft([]);
            setOrchestrationMode("single");
            closeCreate();
            toast.success(
                orchestrationMode === "multi_agent"
                    ? "Multi-agent coordinated objective queued!"
                    : "Autonomous task queued!"
            );
            navigate(`/tasks/${data.task._id}`);
        } catch (err) {
            toast.error(err.message || "Failed to create task.");
        } finally {
            setCreating(false);
        }
    };

    const runAction = async (e, task, action, successMsg) => {
        e.stopPropagation();
        try {
            await api.post(`/tasks/${task._id}/${action}`);
            toast.success(successMsg);
            loadTasks(filter);
        } catch (err) {
            toast.error(err.message || `Failed to ${action} task.`);
        }
    };

    const handleDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/tasks/${deleteTarget._id}`);
            setTasks((prev) => prev.filter((t) => t._id !== deleteTarget._id));
            setDeleteTarget(null);
            toast.success("Task deleted");
        } catch (err) {
            toast.error(err.message || "Failed to delete task.");
        } finally {
            setDeleting(false);
        }
    };

    const columns = [
        {
            key: "title",
            header: "Task",
            render: (row) => (
                <div className="max-w-xs sm:max-w-sm">
                    <div className="flex items-center gap-2">
                        <p className="text-zinc-100 truncate">{row.title}</p>
                        {row.orchestrationMode === "multi_agent" && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 text-[10px] font-medium shrink-0 inline-flex items-center gap-1">
                                <Users className="size-2.5" />
                                Multi-Agent
                            </span>
                        )}
                        {row.parentTaskId && (
                            <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 text-[10px] shrink-0">
                                Subtask
                            </span>
                        )}
                    </div>
                    <p className="text-xs text-zinc-400 truncate">{row.objective || row.description}</p>
                </div>
            ),
        },
        {
            key: "bot",
            header: "Agent",
            render: (row) => (
                <div className="flex items-center gap-2">
                    <BotAvatar name={row.botId?.avatar} className="size-7" />
                    <span className="text-[13px] text-zinc-300">{row.botId?.name || "Agent"}</span>
                </div>
            ),
        },
        {
            key: "status",
            header: "Status",
            render: (row) => (
                <div className="flex items-center gap-2">
                    <StatusBadge status={row.status} />
                    {typeof row.progress === "number" && row.progress > 0 && row.progress < 100 && (
                        <span className="text-[11px] text-zinc-500">{row.progress}%</span>
                    )}
                </div>
            ),
        },
        {
            key: "createdAt",
            header: "Created",
            render: (row) => <span className="text-xs text-zinc-400">{formatDate(row.createdAt)}</span>,
        },
        {
            key: "durationMs",
            header: "Duration",
            render: (row) => <span className="text-xs text-zinc-400">{formatDuration(row.durationMs)}</span>,
        },
        {
            key: "actions",
            header: "",
            className: "text-right",
            render: (row) => (
                <div className="flex items-center justify-end gap-1">
                    {["running", "planning", "queued"].includes(row.status) && (
                        <>
                            <button onClick={(e) => runAction(e, row, "pause", "Task paused")} title="Pause task" className="p-1.5 text-zinc-400 hover:text-amber-300 rounded-full hover:bg-zinc-800 transition cursor-pointer">
                                <PauseCircle className="size-3.5" />
                            </button>
                            <button onClick={(e) => runAction(e, row, "cancel", "Task cancelled")} title="Cancel task" className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-full hover:bg-rose-500/10 transition cursor-pointer">
                                <Ban className="size-3.5" />
                            </button>
                        </>
                    )}
                    {row.status === "paused" && (
                        <button onClick={(e) => runAction(e, row, "resume", "Task resumed")} title="Resume task" className="p-1.5 text-zinc-400 hover:text-emerald-400 rounded-full hover:bg-zinc-800 transition cursor-pointer">
                            <PlayCircle className="size-3.5" />
                        </button>
                    )}
                    {["blocked", "failed", "cancelled"].includes(row.status) && (
                        <button onClick={(e) => runAction(e, row, "retry", "Task restarted")} title="Retry task" className="p-1.5 text-zinc-400 hover:text-zinc-100 rounded-full hover:bg-zinc-800 transition cursor-pointer">
                            <RotateCcw className="size-3.5" />
                        </button>
                    )}
                    <Link to={`/tasks/${row._id}`} onClick={(e) => e.stopPropagation()} title="View details" className="p-1.5 text-zinc-400 hover:text-zinc-100 rounded-full hover:bg-zinc-800 transition">
                        <ExternalLink className="size-3.5" />
                    </Link>
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(row);
                        }}
                        title="Delete task"
                        className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-full hover:bg-rose-500/10 transition cursor-pointer"
                    >
                        <Trash2 className="size-3.5" />
                    </button>
                </div>
            ),
        },
    ];

    return (
        <AppLayout
            title="Tasks & Goals"
            subtitle="Delegate single-agent tasks or coordinate multi-agent objectives with subtask dependencies."
            actions={
                <Button size="sm" onClick={() => setShowCreate(true)}>
                    <Plus className="size-3.5" />
                    New Task
                </Button>
            }
        >
            <div className="flex flex-wrap items-center gap-1.5 mb-5">
                {FILTERS.map((f) => (
                    <button
                        key={f.key}
                        onClick={() => setFilter(f.key)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                            filter === f.key ? "bg-zinc-100 text-zinc-950" : "bg-zinc-900 text-zinc-400 border border-zinc-800 hover:bg-zinc-800 hover:text-zinc-200"
                        }`}
                    >
                        {f.label}
                    </button>
                ))}
            </div>

            {loading ? (
                <LoadingState message="Loading tasks..." />
            ) : tasks.length === 0 ? (
                <EmptyState
                    icon={ListChecks}
                    title="No tasks found"
                    description={filter === "all" ? "Create a single-agent task or a multi-agent coordinated objective to begin autonomous execution." : `No ${filter.replace("_", " ")} tasks right now.`}
                    action={
                        <Button size="sm" onClick={() => setShowCreate(true)}>
                            <Plus className="size-3.5" />
                            Create Task
                        </Button>
                    }
                />
            ) : (
                <Table columns={columns} data={tasks} onRowClick={(row) => navigate(`/tasks/${row._id}`)} />
            )}

            <Modal
                open={showCreate}
                onClose={closeCreate}
                title="Create Task or Multi-Agent Objective"
                description="Assign to a single agent or coordinate dependent subtasks across multiple agents."
                size="lg"
            >
                {bots.length === 0 ? (
                    <div className="text-center py-4 space-y-3">
                        <p className="text-xs text-zinc-400">You need at least one active agent before creating a task.</p>
                        <Link to="/bots/new">
                            <Button size="sm">Create an Agent</Button>
                        </Link>
                    </div>
                ) : (
                    <form onSubmit={handleCreateTask} className="space-y-4">
                        {/* Mode Toggle */}
                        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-zinc-950 border border-zinc-800">
                            <button
                                type="button"
                                onClick={() => setOrchestrationMode("single")}
                                className={`py-2 px-3 rounded-lg text-xs font-medium transition cursor-pointer ${
                                    orchestrationMode === "single"
                                        ? "bg-zinc-800 text-zinc-100"
                                        : "text-zinc-400 hover:text-zinc-200"
                                }`}
                            >
                                Single Agent Task
                            </button>
                            <button
                                type="button"
                                onClick={() => setOrchestrationMode("multi_agent")}
                                className={`py-2 px-3 rounded-lg text-xs font-medium transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                                    orchestrationMode === "multi_agent"
                                        ? "bg-blue-500/20 text-blue-200 border border-blue-500/30"
                                        : "text-zinc-400 hover:text-zinc-200"
                                }`}
                            >
                                <Users className="size-3.5" />
                                Multi-Agent Objective
                            </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <Select
                                label={orchestrationMode === "multi_agent" ? "Lead Coordinator Agent *" : "Assigned Agent *"}
                                value={botId}
                                onChange={(e) => setBotId(e.target.value)}
                            >
                                {bots.map((b) => (
                                    <option key={b._id} value={b._id}>
                                        {b.name}
                                    </option>
                                ))}
                            </Select>
                            <Select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
                                <option value="low">Low</option>
                                <option value="normal">Normal</option>
                                <option value="high">High</option>
                                <option value="urgent">Urgent</option>
                            </Select>
                        </div>

                        <Input
                            label="Task Title (Optional)"
                            placeholder="e.g. Market Research + Executive PDF Report"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                        />

                        <Textarea
                            label="Objective & Instructions *"
                            rows={4}
                            placeholder="Describe the goal, research sources, and any deliverables (MD, PDF, DOCX, CSV, JSON, HTML, or Images)..."
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            required
                        />

                        {orchestrationMode === "multi_agent" && (
                            <div className="space-y-2.5 p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <p className="text-xs font-semibold text-zinc-200">Agent-Specific Subtasks (Optional)</p>
                                        <p className="text-[11px] text-zinc-500">Leave empty for automatic decomposition, or define custom subtasks with dependencies.</p>
                                    </div>
                                    <Button type="button" variant="outline" size="sm" onClick={addSubtaskRow}>
                                        <Plus className="size-3" />
                                        Add Subtask
                                    </Button>
                                </div>

                                {subtasksDraft.map((sub, idx) => (
                                    <div key={sub.key} className="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-[11px] font-semibold text-zinc-400">Subtask #{idx + 1}</span>
                                            <button
                                                type="button"
                                                onClick={() => removeSubtaskRow(idx)}
                                                aria-label={`Remove subtask ${idx + 1}`}
                                                className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                                            >
                                                <X className="size-3.5" />
                                            </button>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                            <Input
                                                placeholder="Subtask title..."
                                                value={sub.title}
                                                onChange={(e) => updateSubtaskRow(idx, "title", e.target.value)}
                                            />
                                            <Select value={sub.agentId} onChange={(e) => updateSubtaskRow(idx, "agentId", e.target.value)}>
                                                {bots.map((b) => (
                                                    <option key={b._id} value={b._id}>
                                                        Agent: {b.name}
                                                    </option>
                                                ))}
                                            </Select>
                                        </div>
                                        {idx > 0 && (
                                            <Select
                                                value={sub.dependsOnKey}
                                                onChange={(e) => updateSubtaskRow(idx, "dependsOnKey", e.target.value)}
                                            >
                                                <option value="">No dependency (run in parallel)</option>
                                                {subtasksDraft.slice(0, idx).map((prevSub, pIdx) => (
                                                    <option key={prevSub.key} value={prevSub.key}>
                                                        Depends on Subtask #{pIdx + 1}: {prevSub.title || "Untitled"}
                                                    </option>
                                                ))}
                                            </Select>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}

                        <div className="flex justify-end gap-2 pt-2">
                            <Button variant="outline" onClick={closeCreate} disabled={creating}>
                                Cancel
                            </Button>
                            <Button type="submit" loading={creating}>
                                <Play className="size-3.5" />
                                Start Execution
                            </Button>
                        </div>
                    </form>
                )}
            </Modal>

            <ConfirmDialog
                open={Boolean(deleteTarget)}
                onClose={() => setDeleteTarget(null)}
                onConfirm={handleDelete}
                loading={deleting}
                title="Delete Task"
                description={`Delete "${deleteTarget?.title}" and its execution history?`}
                confirmLabel="Delete"
            />
        </AppLayout>
    );
}
