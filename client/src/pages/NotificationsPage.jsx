import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, CheckCheck, Check, ArrowRight, ShieldAlert, CheckCircle2, AlertTriangle, Info } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { useSocket } from "../context/SocketContext.jsx";
import { api } from "../services/api.js";

const CATEGORY_ICON = {
    approval: { Icon: ShieldAlert, cls: "text-amber-400 bg-amber-500/10 border-amber-500/20" },
    task_completed: { Icon: CheckCircle2, cls: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20" },
    task_failed: { Icon: AlertTriangle, cls: "text-rose-400 bg-rose-500/10 border-rose-500/20" },
    schedule: { Icon: Info, cls: "text-blue-400 bg-blue-500/10 border-blue-500/20" },
    system: { Icon: Bell, cls: "text-zinc-300 bg-zinc-800 border-zinc-700" },
};

export function NotificationsPage() {
    const navigate = useNavigate();
    const { setUnreadNotifications, subscribe } = useSocket();
    const [notifications, setNotifications] = useState([]);
    const [filter, setFilter] = useState("all");
    const [loading, setLoading] = useState(true);
    const [markingAll, setMarkingAll] = useState(false);

    const loadNotifications = useCallback(async () => {
        setLoading(true);
        try {
            const url = filter === "unread" ? "/notifications?unread=1" : "/notifications";
            const { data } = await api.get(url);
            setNotifications(data.notifications || []);
            setUnreadNotifications(data.unreadCount || 0);
        } catch (err) {
            toast.error(err.message || "Failed to load notifications");
        } finally {
            setLoading(false);
        }
    }, [filter, setUnreadNotifications]);

    useEffect(() => {
        loadNotifications();
    }, [loadNotifications]);

    useEffect(() => {
        return subscribe("notification:created", (notif) => {
            if (!notif) return;
            setNotifications((prev) => [notif, ...prev]);
        });
    }, [subscribe]);

    const markRead = async (item) => {
        if (item.read) return;
        try {
            await api.patch(`/notifications/${item._id}/read`);
            setNotifications((prev) => prev.map((n) => (n._id === item._id ? { ...n, read: true } : n)));
            setUnreadNotifications((c) => Math.max(0, c - 1));
        } catch (err) {
            toast.error(err.message || "Failed to mark read");
        }
    };

    const markAllRead = async () => {
        setMarkingAll(true);
        try {
            await api.post("/notifications/read-all");
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
            setUnreadNotifications(0);
            toast.success("All notifications marked as read");
        } catch (err) {
            toast.error(err.message || "Failed to mark all as read");
        } finally {
            setMarkingAll(false);
        }
    };

    const openTarget = async (item) => {
        await markRead(item);
        if (item.relatedTaskId) {
            navigate(`/tasks/${item.relatedTaskId}`);
        }
    };

    const unreadCount = notifications.filter((n) => !n.read).length;

    return (
        <AppLayout
            title="Notifications"
            subtitle="Proactive alerts for approvals, finished autonomous runs, schedule triggers, and failures."
            actions={
                <Button variant="outline" size="sm" onClick={markAllRead} loading={markingAll} disabled={unreadCount === 0}>
                    <CheckCheck className="size-4" />
                    Mark All Read
                </Button>
            }
        >
            <div className="space-y-5">
                <div className="flex items-center gap-2">
                    {[
                        { id: "all", label: "All Notifications" },
                        { id: "unread", label: "Unread Only" },
                    ].map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setFilter(tab.id)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
                                filter === tab.id
                                    ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                                    : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-100"
                            }`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                {loading ? (
                    <LoadingState label="Loading notifications..." />
                ) : notifications.length === 0 ? (
                    <EmptyState
                        icon={Bell}
                        title={filter === "unread" ? "All caught up" : "No notifications yet"}
                        description="When background agents finish tasks or request human approval, alerts will appear here."
                    />
                ) : (
                    <div className="space-y-3">
                        {notifications.map((item) => {
                            const meta = CATEGORY_ICON[item.category] || CATEGORY_ICON.system;
                            const Icon = meta.Icon;
                            return (
                                <Card
                                    key={item._id}
                                    className={`transition ${
                                        item.read ? "opacity-80" : "border-blue-500/40 bg-zinc-900"
                                    }`}
                                >
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                        <div className="flex items-start gap-3 min-w-0">
                                            <div className={`p-2 rounded-xl border shrink-0 ${meta.cls}`}>
                                                <Icon className="size-4" />
                                            </div>
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2">
                                                    <h3 className="text-sm font-medium text-zinc-100">{item.title}</h3>
                                                    {!item.read && <span className="size-2 rounded-full bg-blue-400 shrink-0" />}
                                                </div>
                                                <p className="text-xs sm:text-sm text-zinc-400 mt-0.5 leading-relaxed">{item.message || item.body}</p>
                                                <p className="text-[11px] text-zinc-500 mt-1.5">
                                                    {item.createdAt ? new Date(item.createdAt).toLocaleString() : "Just now"}
                                                </p>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0">
                                            {!item.read && (
                                                <Button variant="ghost" size="sm" onClick={() => markRead(item)}>
                                                    <Check className="size-3.5" />
                                                    Mark Read
                                                </Button>
                                            )}
                                            {item.relatedTaskId && (
                                                <Button variant="secondary" size="sm" onClick={() => openTarget(item)}>
                                                    Open Task
                                                    <ArrowRight className="size-3.5" />
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                </Card>
                            );
                        })}
                    </div>
                )}
            </div>
        </AppLayout>
    );
}
