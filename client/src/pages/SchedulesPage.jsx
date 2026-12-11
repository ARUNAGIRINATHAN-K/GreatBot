import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarClock, Plus, Play, Power, Trash2, Clock, Bot } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Input, Textarea, Select } from "../components/ui/Input.jsx";
import { Modal, ConfirmDialog } from "../components/ui/Modal.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { api } from "../services/api.js";

const DEFAULT_FORM = {
    agentId: "",
    name: "",
    objective: "",
    scheduleType: "cron",
    cronExpression: "0 9 * * 1-5",
    intervalMinutes: 60,
    runAt: "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    enabled: true,
};

export function SchedulesPage() {
    const navigate = useNavigate();
    const [schedules, setSchedules] = useState([]);
    const [agents, setAgents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [modalOpen, setModalOpen] = useState(false);
    const [form, setForm] = useState(DEFAULT_FORM);
    const [saving, setSaving] = useState(false);
    const [busyId, setBusyId] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const [schedRes, agentsRes] = await Promise.all([api.get("/schedules"), api.get("/agents")]);
            setSchedules(schedRes.data.schedules || []);
            const agentList = agentsRes.data.agents || [];
            setAgents(agentList);
            setForm((prev) => ({
                ...prev,
                agentId: prev.agentId || agentList[0]?._id || "",
            }));
        } catch (err) {
            toast.error(err.message || "Failed to load schedules");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    const handleCreate = async (e) => {
        e.preventDefault();
        if (!form.agentId) {
            toast.error("Create an agent first before scheduling a job.");
            return;
        }
        setSaving(true);
        try {
            const payload = {
                agentId: form.agentId,
                name: form.name.trim(),
                objective: form.objective.trim(),
                scheduleType: form.scheduleType,
                timezone: form.timezone.trim() || "UTC",
                enabled: form.enabled,
            };
            if (form.scheduleType === "cron") payload.cronExpression = form.cronExpression.trim();
            if (form.scheduleType === "interval") payload.intervalMinutes = Number(form.intervalMinutes) || 60;
            if (form.scheduleType === "once") payload.runAt = form.runAt ? new Date(form.runAt).toISOString() : null;

            const { data } = await api.post("/schedules", payload);
            setSchedules((prev) => [data.schedule, ...prev]);
            toast.success("Schedule created");
            setModalOpen(false);
            setForm((prev) => ({ ...DEFAULT_FORM, agentId: prev.agentId }));
        } catch (err) {
            toast.error(err.message || "Failed to create schedule");
        } finally {
            setSaving(false);
        }
    };

    const handleToggle = async (schedule) => {
        setBusyId(schedule._id);
        try {
            const { data } = await api.post(`/schedules/${schedule._id}/toggle`);
            setSchedules((prev) =>
                prev.map((s) => (s._id === schedule._id ? { ...s, ...data.schedule } : s))
            );
            toast.success(data.schedule.enabled ? "Schedule enabled" : "Schedule paused");
        } catch (err) {
            toast.error(err.message || "Failed to toggle schedule");
        } finally {
            setBusyId(null);
        }
    };

    const handleRunNow = async (schedule) => {
        setBusyId(schedule._id);
        try {
            const { data } = await api.post(`/schedules/${schedule._id}/run-now`);
            toast.success("Scheduled task queued now");
            if (data.task?._id) {
                navigate(`/tasks/${data.task._id}`);
            } else {
                loadData();
            }
        } catch (err) {
            toast.error(err.message || "Failed to trigger schedule");
        } finally {
            setBusyId(null);
        }
    };

    const handleDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/schedules/${deleteTarget._id}`);
            setSchedules((prev) => prev.filter((s) => s._id !== deleteTarget._id));
            toast.success("Schedule deleted");
            setDeleteTarget(null);
        } catch (err) {
            toast.error(err.message || "Failed to delete schedule");
        } finally {
            setDeleting(false);
        }
    };

    const formatCadence = (s) => {
        if (s.scheduleType === "cron") return `Cron: ${s.cronExpression}`;
        if (s.scheduleType === "interval") return `Every ${s.intervalMinutes} min`;
        return `One-time: ${s.runAt ? new Date(s.runAt).toLocaleString() : "Unset"}`;
    };

    return (
        <AppLayout
            title="Schedules & Automations"
            subtitle="Run autonomous agent tasks on recurring cron expressions, intervals, or one-time triggers."
            actions={
                <Button onClick={() => setModalOpen(true)} size="sm" disabled={agents.length === 0}>
                    <Plus className="size-4" />
                    New Schedule
                </Button>
            }
        >
            {loading ? (
                <LoadingState label="Loading schedules..." />
            ) : schedules.length === 0 ? (
                <EmptyState
                    icon={CalendarClock}
                    title="No scheduled automations yet"
                    description={
                        agents.length === 0
                            ? "Create an autonomous agent first, then assign recurring or one-time background schedules."
                            : "Create daily briefings, inbox checks, or recurring research jobs that execute even while you're offline."
                    }
                    action={
                        agents.length === 0 ? (
                            <Button onClick={() => navigate("/bots/new")}>Create Agent</Button>
                        ) : (
                            <Button onClick={() => setModalOpen(true)}>
                                <Plus className="size-4" />
                                Create Schedule
                            </Button>
                        )
                    }
                />
            ) : (
                <div className="space-y-3">
                    {schedules.map((sched) => (
                        <Card key={sched._id} className="hover:border-zinc-700/80 transition">
                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                <div className="space-y-2 min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2.5">
                                        <h3 className="text-sm sm:text-base font-medium text-zinc-100 truncate">{sched.name}</h3>
                                        <StatusBadge status={sched.enabled ? "active" : "paused"} />
                                        <span className="px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-400 font-mono">
                                            {formatCadence(sched)}
                                        </span>
                                    </div>
                                    <p className="text-xs sm:text-sm text-zinc-400 line-clamp-2">{sched.objective}</p>
                                    <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-500">
                                        <span className="inline-flex items-center gap-1.5 text-zinc-300">
                                            <Bot className="size-3.5 text-zinc-500" />
                                            {sched.agent?.name || "Assigned Agent"}
                                        </span>
                                        <span className="inline-flex items-center gap-1.5">
                                            <Clock className="size-3.5 text-zinc-500" />
                                            Next run: {sched.nextRunAt ? new Date(sched.nextRunAt).toLocaleString() : "Paused"}
                                        </span>
                                        <span>Runs: {sched.runCount || 0}</span>
                                        <span>TZ: {sched.timezone || "UTC"}</span>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        loading={busyId === sched._id}
                                        onClick={() => handleRunNow(sched)}
                                    >
                                        <Play className="size-3.5" />
                                        Run Now
                                    </Button>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={busyId === sched._id}
                                        onClick={() => handleToggle(sched)}
                                    >
                                        <Power className="size-3.5" />
                                        {sched.enabled ? "Pause" : "Enable"}
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-label="Delete schedule"
                                        onClick={() => setDeleteTarget(sched)}
                                        className="text-zinc-400 hover:text-rose-400"
                                    >
                                        <Trash2 className="size-4" />
                                    </Button>
                                </div>
                            </div>
                        </Card>
                    ))}
                </div>
            )}

            <Modal
                open={modalOpen}
                onClose={() => setModalOpen(false)}
                title="Create Scheduled Automation"
                description="The background worker checks due schedules continuously and queues autonomous tasks automatically."
            >
                <form onSubmit={handleCreate} className="space-y-4">
                    <Select
                        label="Agent"
                        value={form.agentId}
                        onChange={(e) => setForm((f) => ({ ...f, agentId: e.target.value }))}
                        required
                    >
                        {agents.map((a) => (
                            <option key={a._id} value={a._id}>
                                {a.name} ({a.role || "Agent"})
                            </option>
                        ))}
                    </Select>

                    <Input
                        label="Schedule Name"
                        placeholder="Weekday Morning Briefing"
                        value={form.name}
                        onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                        required
                    />

                    <Textarea
                        label="Task Objective"
                        rows={3}
                        placeholder="Compile open priorities, review memory highlights, and generate a concise markdown briefing report."
                        value={form.objective}
                        onChange={(e) => setForm((f) => ({ ...f, objective: e.target.value }))}
                        required
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Select
                            label="Schedule Type"
                            value={form.scheduleType}
                            onChange={(e) => setForm((f) => ({ ...f, scheduleType: e.target.value }))}
                        >
                            <option value="cron">Cron Expression</option>
                            <option value="interval">Fixed Interval (Minutes)</option>
                            <option value="once">One-Time Execution</option>
                        </Select>

                        <Input
                            label="Timezone"
                            placeholder="UTC"
                            value={form.timezone}
                            onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value }))}
                        />
                    </div>

                    {form.scheduleType === "cron" && (
                        <Input
                            label="Cron Expression"
                            placeholder="0 9 * * 1-5"
                            helperText="Standard 5-field cron (minute hour day month weekday). Example: 0 9 * * 1-5 = Weekdays at 9:00 AM."
                            value={form.cronExpression}
                            onChange={(e) => setForm((f) => ({ ...f, cronExpression: e.target.value }))}
                            required
                        />
                    )}

                    {form.scheduleType === "interval" && (
                        <Input
                            label="Interval (Minutes)"
                            type="number"
                            min={1}
                            max={43200}
                            value={form.intervalMinutes}
                            onChange={(e) => setForm((f) => ({ ...f, intervalMinutes: Number(e.target.value) }))}
                            required
                        />
                    )}

                    {form.scheduleType === "once" && (
                        <Input
                            label="Run At"
                            type="datetime-local"
                            value={form.runAt}
                            onChange={(e) => setForm((f) => ({ ...f, runAt: e.target.value }))}
                            required
                        />
                    )}

                    <div className="flex items-center justify-end gap-2.5 pt-2">
                        <Button variant="outline" onClick={() => setModalOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" loading={saving}>
                            Create Schedule
                        </Button>
                    </div>
                </form>
            </Modal>

            <ConfirmDialog
                open={Boolean(deleteTarget)}
                onClose={() => setDeleteTarget(null)}
                onConfirm={handleDelete}
                loading={deleting}
                title="Delete schedule?"
                description={`"${deleteTarget?.name || ""}" will stop triggering future runs. Past tasks remain in history.`}
                confirmLabel="Delete Schedule"
            />
        </AppLayout>
    );
}
