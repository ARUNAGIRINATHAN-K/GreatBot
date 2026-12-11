import { useEffect, useState, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Activity, Search, RefreshCw, ArrowUpRight, Info, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Input, Select } from "../components/ui/Input.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { useSocket } from "../context/SocketContext.jsx";
import { api } from "../services/api.js";

const STATUS_OPTIONS = ["all", "pending", "running", "completed", "failed", "warning", "info"];

const SEVERITY_META = {
    info: { Icon: Info, badge: "bg-blue-500/10 text-blue-300 border-blue-500/20" },
    success: { Icon: CheckCircle2, badge: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20" },
    warning: { Icon: AlertTriangle, badge: "bg-amber-500/10 text-amber-300 border-amber-500/20" },
    error: { Icon: XCircle, badge: "bg-rose-500/10 text-rose-300 border-rose-500/20" },
};

export function ActivityPage() {
    const { subscribe } = useSocket();
    const [searchParams] = useSearchParams();
    const [events, setEvents] = useState([]);
    const [agents, setAgents] = useState([]);
    const [tasks, setTasks] = useState([]);
    const [loading, setLoading] = useState(true);

    const [agentId, setAgentId] = useState(searchParams.get("agentId") || "all");
    const [taskId, setTaskId] = useState(searchParams.get("taskId") || "all");
    const [statusFilter, setStatusFilter] = useState("all");
    const [eventFilter, setEventFilter] = useState("");
    const [fromDate, setFromDate] = useState("");
    const [toDate, setToDate] = useState("");

    useEffect(() => {
        Promise.all([
            api.get("/agents").catch(() => ({ data: { agents: [] } })),
            api.get("/tasks?limit=50").catch(() => ({ data: { tasks: [] } })),
        ]).then(([aRes, tRes]) => {
            setAgents(aRes.data.agents || []);
            setTasks(tRes.data.tasks || []);
        });
    }, []);

    const fetchActivity = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams({ limit: "80" });
            if (agentId !== "all") params.set("agentId", agentId);
            if (taskId !== "all") params.set("taskId", taskId);
            if (statusFilter !== "all") params.set("status", statusFilter);
            if (eventFilter.trim()) params.set("eventType", eventFilter.trim());
            if (fromDate) params.set("from", fromDate);
            if (toDate) params.set("to", toDate);
            const { data } = await api.get(`/activity?${params.toString()}`);
            setEvents(data.events || []);
        } catch (err) {
            toast.error(err.message || "Failed to load activity logs");
        } finally {
            setLoading(false);
        }
    }, [agentId, taskId, statusFilter, eventFilter, fromDate, toDate]);

    useEffect(() => {
        const timer = setTimeout(fetchActivity, eventFilter ? 250 : 0);
        return () => clearTimeout(timer);
    }, [fetchActivity, eventFilter]);

    useEffect(() => {
        return subscribe("activity:created", (evt) => {
            if (!evt) return;
            if (agentId !== "all" && evt.agentId !== agentId) return;
            if (taskId !== "all" && evt.taskId !== taskId && evt.parentTaskId !== taskId) return;
            if (statusFilter !== "all" && evt.status !== statusFilter) return;
            if (eventFilter.trim() && !String(evt.eventType || "").toLowerCase().includes(eventFilter.trim().toLowerCase())) {
                return;
            }
            setEvents((prev) => [evt, ...prev].slice(0, 100));
        });
    }, [subscribe, agentId, taskId, statusFilter, eventFilter]);

    return (
        <AppLayout
            title="Activity Logs"
            subtitle="Real-time, persistent audit trail of agent reasoning, tool executions, subtasks, reports, and approvals."
            actions={
                <Button variant="outline" size="sm" onClick={fetchActivity}>
                    <RefreshCw className="size-3.5" />
                    Refresh
                </Button>
            }
        >
            <div className="space-y-5">
                <Card className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                        <Select label="Agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                            <option value="all">All Agents</option>
                            {agents.map((a) => (
                                <option key={a._id} value={a._id}>
                                    {a.name}
                                </option>
                            ))}
                        </Select>

                        <Select label="Task" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
                            <option value="all">All Tasks</option>
                            {tasks.map((t) => (
                                <option key={t._id} value={t._id}>
                                    {t.title}
                                </option>
                            ))}
                        </Select>

                        <Select label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                            {STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st}>
                                    {st === "all" ? "All Statuses" : st.charAt(0).toUpperCase() + st.slice(1)}
                                </option>
                            ))}
                        </Select>

                        <Input label="From Date" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                        <Input label="To Date" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                        <div className="w-full sm:max-w-md">
                            <Input
                                icon={Search}
                                placeholder="Filter by event type (e.g. task, tool, report, coordination)..."
                                value={eventFilter}
                                onChange={(e) => setEventFilter(e.target.value)}
                            />
                        </div>
                        {(agentId !== "all" || taskId !== "all" || statusFilter !== "all" || eventFilter || fromDate || toDate) && (
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                    setAgentId("all");
                                    setTaskId("all");
                                    setStatusFilter("all");
                                    setEventFilter("");
                                    setFromDate("");
                                    setToDate("");
                                }}
                            >
                                Reset Filters
                            </Button>
                        )}
                    </div>
                </Card>

                {loading ? (
                    <LoadingState label="Loading activity logs..." />
                ) : events.length === 0 ? (
                    <EmptyState
                        icon={Activity}
                        title="No matching activity logs"
                        description="Agent runs, subtask assignments, tool executions, report exports, and approvals appear here in real time."
                    />
                ) : (
                    <Card padding={false} className="overflow-hidden">
                        <div className="divide-y divide-zinc-800/80">
                            {events.map((evt) => {
                                const meta = SEVERITY_META[evt.severity] || SEVERITY_META.info;
                                const SevIcon = meta.Icon;
                                return (
                                    <div key={evt._id} className="p-4 hover:bg-zinc-800/30 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        <div className="flex items-start gap-3 min-w-0">
                                            <div className={`mt-0.5 p-1.5 rounded-lg border shrink-0 ${meta.badge}`}>
                                                <SevIcon className="size-3.5" />
                                            </div>
                                            <div className="min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="font-mono text-xs text-zinc-100">{evt.eventType}</span>
                                                    {evt.status && (
                                                        <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px] uppercase">
                                                            {evt.status}
                                                        </span>
                                                    )}
                                                    {evt.agent?.name && (
                                                        <span className="text-[11px] text-blue-300">Agent: {evt.agent.name}</span>
                                                    )}
                                                    <span className="text-[11px] text-zinc-500">
                                                        {evt.createdAt ? new Date(evt.createdAt).toLocaleString() : "Just now"}
                                                    </span>
                                                </div>
                                                <p className="text-sm text-zinc-300 mt-0.5 break-words">{evt.description}</p>
                                            </div>
                                        </div>

                                        {evt.taskId && (
                                            <Link
                                                to={`/tasks/${evt.taskId}`}
                                                className="inline-flex items-center gap-1 text-xs text-blue-300 hover:text-blue-200 shrink-0"
                                            >
                                                Inspect Task
                                                <ArrowUpRight className="size-3.5" />
                                            </Link>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </Card>
                )}
            </div>
        </AppLayout>
    );
}
