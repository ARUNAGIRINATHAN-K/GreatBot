import { useState, useEffect, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Bot as BotIcon, MessageSquare, Play, MoreVertical, Trash2, Pencil, PauseCircle, PlayCircle, Activity } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { Dropdown } from "../components/ui/Dropdown.jsx";
import { ConfirmDialog, Modal } from "../components/ui/Modal.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { BotAvatar } from "../utils/botIcons.jsx";
import { api } from "../services/api.js";

export function BotsPage() {
    const navigate = useNavigate();
    const [bots, setBots] = useState([]);
    const [loading, setLoading] = useState(true);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [detailBot, setDetailBot] = useState(null);

    const loadData = useCallback(async () => {
        try {
            const { data } = await api.get("/agents");
            setBots(data.agents || []);
        } catch (err) {
            toast.error(err.message || "Failed to load agents.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    const handleToggleStatus = async (bot) => {
        try {
            const { data } = await api.post(`/agents/${bot._id}/toggle`);
            setBots((prev) => prev.map((b) => (b._id === bot._id ? data.agent : b)));
            toast.success(`${bot.name} is now ${data.agent.status}`);
        } catch (err) {
            toast.error(err.message || "Failed to update agent status.");
        }
    };

    const handleDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/agents/${deleteTarget._id}`);
            setBots((prev) => prev.filter((b) => b._id !== deleteTarget._id));
            toast.success(`Deleted "${deleteTarget.name}"`);
            setDeleteTarget(null);
        } catch (err) {
            toast.error(err.message || "Failed to delete agent.");
        } finally {
            setDeleting(false);
        }
    };

    const capabilityLabels = (tools = {}) => {
        const list = [];
        if (tools.webSearch) list.push("Web Search");
        if (tools.browserAutomation) list.push("Browser");
        if (tools.apiRequests) list.push("HTTP API");
        if (tools.reportGeneration) list.push("Reports");
        if (tools.imageGeneration) list.push("Image Gen");
        if (tools.memoryTools !== false) list.push("Memory");
        if (tools.integrations) list.push("Integrations");
        return list;
    };

    return (
        <AppLayout
            title="My Agents"
            subtitle="Create, configure, pause, and manage your always-on AI agents."
            actions={
                <Link to="/bots/new">
                    <Button size="sm">
                        <Plus className="size-3.5" />
                        Create Agent
                    </Button>
                </Link>
            }
        >
            {loading ? (
                <LoadingState message="Loading your agents..." />
            ) : (
                <div className="space-y-8">
                    {bots.length === 0 ? (
                        <EmptyState
                            icon={BotIcon}
                            title="No agents yet"
                            description="Create a custom autonomous agent from scratch or start with a ready-to-use template."
                            action={
                                <Link to="/bots/new">
                                    <Button>
                                        <Plus className="size-3.5" />
                                        Create your first agent
                                    </Button>
                                </Link>
                            }
                        />
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                            {bots.map((bot) => (
                                <Card key={bot._id} className="flex flex-col justify-between">
                                    <div>
                                        <div className="flex items-start justify-between gap-3">
                                            <button
                                                type="button"
                                                onClick={() => setDetailBot(bot)}
                                                className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                                            >
                                                <BotAvatar name={bot.avatar} className="size-12 shrink-0" />
                                                <div className="min-w-0">
                                                    <h3 className="text-base font-medium text-zinc-100 truncate hover:underline">{bot.name}</h3>
                                                    <div className="mt-1">
                                                        <StatusBadge status={bot.status || "active"} />
                                                    </div>
                                                </div>
                                            </button>
                                            <div className="flex items-center gap-1.5 shrink-0">
                                                <Dropdown
                                                    trigger={
                                                        <button
                                                            type="button"
                                                            aria-label={`Manage ${bot.name}`}
                                                            className="p-1.5 text-zinc-400 hover:text-zinc-100 rounded-full hover:bg-zinc-800 transition cursor-pointer"
                                                        >
                                                            <MoreVertical className="size-4" />
                                                        </button>
                                                    }
                                                    items={[
                                                        {
                                                            label: "View details",
                                                            icon: BotIcon,
                                                            onClick: () => setDetailBot(bot),
                                                        },
                                                        {
                                                            label: "View activity",
                                                            icon: Activity,
                                                            onClick: () => navigate(`/activity?agentId=${bot._id}`),
                                                        },
                                                        {
                                                            label: "Edit configuration",
                                                            icon: Pencil,
                                                            onClick: () => navigate(`/bots/${bot._id}/edit`),
                                                        },
                                                        {
                                                            label: bot.status === "paused" ? "Activate agent" : "Pause agent",
                                                            icon: bot.status === "paused" ? PlayCircle : PauseCircle,
                                                            onClick: () => handleToggleStatus(bot),
                                                        },
                                                        {
                                                            label: "Delete",
                                                            icon: Trash2,
                                                            danger: true,
                                                            onClick: () => setDeleteTarget(bot),
                                                        },
                                                    ]}
                                                />
                                            </div>
                                        </div>

                                        <p className="text-xs text-zinc-400 mt-3 line-clamp-2 min-h-8 leading-relaxed">{bot.description || "No description provided."}</p>

                                        <div className="flex flex-wrap gap-1.5 mt-3">
                                            {capabilityLabels(bot.enabledTools).map((cap) => (
                                                <span key={cap} className="px-2 py-0.5 text-[11px] font-medium bg-zinc-800 text-zinc-300 border border-zinc-700/60 rounded-md">
                                                    {cap}
                                                </span>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 mt-5 pt-3 border-t border-zinc-800">
                                        <Link to={`/bots/${bot._id}/chat`} className="flex-1">
                                            <Button variant="outline" size="sm" className="w-full">
                                                <MessageSquare className="size-3.5" />
                                                Chat
                                            </Button>
                                        </Link>
                                        <Link to={`/tasks?new=1&botId=${bot._id}`} className="flex-1">
                                            <Button size="sm" className="w-full" disabled={bot.status === "paused"}>
                                                <Play className="size-3.5" />
                                                Run Task
                                            </Button>
                                        </Link>
                                    </div>
                                </Card>
                            ))}
                        </div>
                    )}
                </div>
            )}

            <ConfirmDialog
                open={Boolean(deleteTarget)}
                onClose={() => setDeleteTarget(null)}
                onConfirm={handleDelete}
                loading={deleting}
                title="Delete Agent"
                description={`Are you sure you want to delete "${deleteTarget?.name}"? Existing task history will remain, but this agent cannot be recovered.`}
                confirmLabel="Delete Agent"
            />

            <Modal open={Boolean(detailBot)} onClose={() => setDetailBot(null)} title={detailBot?.name || "Agent Details"} description={detailBot?.description}>
                {detailBot && (
                    <div className="space-y-4 text-xs">
                        <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                            <div>
                                <span className="text-zinc-500">Provider:</span>{" "}
                                <span className="text-zinc-200 uppercase">{detailBot.modelConfig?.provider || "auto"}</span>
                            </div>
                            <div>
                                <span className="text-zinc-500">Model:</span>{" "}
                                <span className="text-zinc-200">{detailBot.modelConfig?.model || "gemini-4-hydrogen"}</span>
                            </div>
                        </div>
                        <div>
                            <p className="text-sm text-zinc-200 mb-2">System Instructions</p>
                            <pre className="p-3 bg-zinc-950 border border-zinc-800 rounded-xl whitespace-pre-wrap font-sans text-zinc-300 leading-relaxed">
                                {detailBot.instructions || "No custom instructions."}
                            </pre>
                        </div>

                        <div className="flex justify-end gap-2 pt-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    const id = detailBot._id;
                                    setDetailBot(null);
                                    navigate(`/bots/${id}/edit`);
                                }}
                            >
                                Edit Agent
                            </Button>
                            <Button
                                size="sm"
                                onClick={() => {
                                    const id = detailBot._id;
                                    setDetailBot(null);
                                    navigate(`/tasks?new=1&botId=${id}`);
                                }}
                            >
                                Start Task
                            </Button>
                        </div>
                    </div>
                )}
            </Modal>
        </AppLayout>
    );
}
