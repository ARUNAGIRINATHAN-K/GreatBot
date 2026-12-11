import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { Activity, Search, RefreshCw, ArrowUpRight, Info, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Input } from "../components/ui/Input.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { useSocket } from "../context/SocketContext.jsx";
import { api } from "../services/api.js";

const SEVERITIES = ["all", "info", "success", "warning", "error"];

const SEVERITY_META = {
    info: { Icon: Info, badge: "bg-blue-500/10 text-blue-300 border-blue-500/20" },
    success: { Icon: CheckCircle2, badge: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20" },
    warning: { Icon: AlertTriangle, badge: "bg-amber-500/10 text-amber-300 border-amber-500/20" },
    error: { Icon: XCircle, badge: "bg-rose-500/10 text-rose-300 border-rose-500/20" },
};

export function ActivityPage() {
    const { subscribe } = useSocket();
    const [events, setEvents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [severity, setSeverity] = useState("all");
    const [eventFilter, setEventFilter] = useState("");

    const fetchActivity = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams({ limit: "60" });
            if (severity !== "all") params.set("severity", severity);
            if (eventFilter.trim()) params.set("eventType", eventFilter.trim());
            const { data } = await api.get(`/activity?${params.toString()}`);
            setEvents(data.events || []);
        } catch (err) {
            toast.error(err.message || "Failed to load activity stream");
        } finally {
            setLoading(false);
        }
    }, [severity, eventFilter]);

    useEffect(() => {
        const timer = setTimeout(fetchActivity, eventFilter ? 250 : 0);
        return () => clearTimeout(timer);
    }, [fetchActivity, eventFilter]);

    useEffect(() => {
        return subscribe("activity:created", (evt) => {
            if (!evt) return;
            if (severity !== "all" && evt.severity !== severity) return;
            if (eventFilter.trim() && !String(evt.eventType || "").toLowerCase().includes(eventFilter.trim().toLowerCase())) {
                return;
            }
            setEvents((prev) => [evt, ...prev].slice(0, 80));
        });
    }, [subscribe, severity, eventFilter]);

    return (
        <AppLayout
            title="Live Activity Audit"
            subtitle="Real-time operational log of agent actions, tool executions, approvals, schedules, and security events."
            actions={
                <Button variant="outline" size="sm" onClick={fetchActivity}>
                    <RefreshCw className="size-3.5" />
                    Refresh
                </Button>
            }
        >
            <div className="space-y-5">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {SEVERITIES.map((sev) => (
                            <button
                                key={sev}
                                type="button"
                                onClick={() => setSeverity(sev)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-medium capitalize border transition cursor-pointer ${
                                    severity === sev
                                        ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                                        : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-100"
                                }`}
                            >
                                {sev}
                            </button>
                        ))}
                    </div>

                    <div className="w-full md:w-72">
                        <Input
                            icon={Search}
                            placeholder="Filter by event type (e.g. task, tool)..."
                            value={eventFilter}
                            onChange={(e) => setEventFilter(e.target.value)}
                        />
                    </div>
                </div>

                {loading ? (
                    <LoadingState label="Loading activity audit trail..." />
                ) : events.length === 0 ? (
                    <EmptyState
                        icon={Activity}
                        title="No activity recorded yet"
                        description="Agent runs, approvals, schedules, and memory updates appear here in real time."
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
                                                    <span className="font-mono text-xs text-zinc-200">{evt.eventType}</span>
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
