import { useState, useEffect, useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Plus, ListChecks, Play, RotateCcw, Ban, Trash2, ExternalLink, PauseCircle, PlayCircle } from "lucide-react";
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
    const [botId, setBotId] = useState(searchParams.get("botId") || "");
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [priority, setPriority] = useState("normal");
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
            const { data } = await api.post("/tasks", {
                agentId: botId,
                title: title.trim() || undefined,
                objective: description.trim(),
                description: description.trim(),
                priority,
            });
            setTitle("");
            setDescription("");
            closeCreate();
            toast.success("Autonomous task queued!");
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
                    <p className="text-zinc-100 truncate">{row.title}</p>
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
            render: (row) => <StatusBadge status={row.status} />,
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
                    {["failed", "cancelled"].includes(row.status) && (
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
            subtitle="Delegate multi-step objectives to background workers and track live progress."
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
                    description={filter === "all" ? "Create a task and assign it to one of your agents to begin autonomous execution." : `No ${filter.replace("_", " ")} tasks right now.`}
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

            <Modal open={showCreate} onClose={closeCreate} title="Create New Task" description="Select an agent and define the autonomous objective.">
                {bots.length === 0 ? (
                    <div className="text-center py-4 space-y-3">
                        <p className="text-xs text-zinc-400">You need at least one active agent before creating a task.</p>
                        <Link to="/bots/new">
                            <Button size="sm">Create an Agent</Button>
                        </Link>
                    </div>
                ) : (
                    <form onSubmit={handleCreateTask} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <Select label="Assigned Agent *" value={botId} onChange={(e) => setBotId(e.target.value)}>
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

                        <Input label="Task Title (Optional)" placeholder="e.g. Compare AI CRM tools and export CSV" value={title} onChange={(e) => setTitle(e.target.value)} />

                        <Textarea
                            label="Objective & Instructions *"
                            rows={5}
                            placeholder="Describe the goal, websites or APIs to check, and any downloadable report format (MD, CSV, TXT, JSON) you want generated..."
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            required
                        />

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
