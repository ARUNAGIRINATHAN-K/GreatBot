import { useState, useEffect, useRef, useCallback } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import {
    ArrowLeft,
    Send,
    Trash2,
    Wrench,
    Download,
    FileText,
    Loader2,
    MessageSquare,
    Play,
    ShieldAlert,
    Check,
    X,
    Brain,
    Search,
    Paperclip,
} from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Button } from "../components/ui/Button.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { ConfirmDialog } from "../components/ui/Modal.jsx";
import { Markdown } from "../components/ui/Markdown.jsx";
import { BotAvatar, formatBytes } from "../utils/botIcons.jsx";
import { api, downloadAuthenticatedFile, getAccessToken } from "../services/api.js";
import { useSocket } from "../context/SocketContext.jsx";

export function BotChatPage() {
    const { botId } = useParams();
    const navigate = useNavigate();
    const { refreshCounters } = useSocket();
    const fileInputRef = useRef(null);
    const [bot, setBot] = useState(null);
    const [messages, setMessages] = useState([]);
    const [pendingApprovals, setPendingApprovals] = useState([]);
    const [input, setInput] = useState("");
    const [searchQuery, setSearchQuery] = useState("");
    const [attachedFiles, setAttachedFiles] = useState([]);
    const [uploadingAttachment, setUploadingAttachment] = useState(false);
    const [loading, setLoading] = useState(true);
    const [sending, setSending] = useState(false);
    const [streamText, setStreamText] = useState("");
    const [streamStatus, setStreamStatus] = useState("");
    const [escalating, setEscalating] = useState(false);
    const [showClearConfirm, setShowClearConfirm] = useState(false);
    const bottomRef = useRef(null);

    const loadChat = useCallback(async (q = "") => {
        try {
            const url = q.trim()
                ? `/conversations/agent/${botId}?q=${encodeURIComponent(q.trim())}`
                : `/conversations/agent/${botId}`;
            const { data } = await api.get(url);
            setBot(data.agent);
            setMessages(data.messages || []);
            setPendingApprovals(data.pendingApprovals || []);
        } catch (err) {
            toast.error(err.message || "Failed to load conversation.");
        } finally {
            setLoading(false);
        }
    }, [botId]);

    useEffect(() => {
        const timer = setTimeout(() => loadChat(searchQuery), searchQuery ? 250 : 0);
        return () => clearTimeout(timer);
    }, [loadChat, searchQuery]);

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages, sending, streamText]);

    const handleAttachUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setUploadingAttachment(true);
        try {
            const formData = new FormData();
            formData.append("file", file);
            formData.append("folder", "chat-attachments");
            const { data } = await api.post("/files/upload", formData, {
                headers: { "Content-Type": "multipart/form-data" },
            });
            setAttachedFiles((prev) => [...prev, data.file]);
            toast.success(`Attached "${data.file.originalName}"`);
        } catch (err) {
            toast.error(err.message || "Failed to attach file.");
        } finally {
            setUploadingAttachment(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    };

    const handleSend = async (e) => {
        e.preventDefault();
        const text = input.trim();
        if (!text || sending) return;

        const currentAttachments = [...attachedFiles];
        setInput("");
        setAttachedFiles([]);
        setStreamText("");
        setStreamStatus("Connecting...");

        const optimisticId = `temp-${Date.now()}`;
        setMessages((prev) => [
            ...prev,
            {
                _id: optimisticId,
                role: "user",
                content: text,
                attachments: currentAttachments.map((f) => ({ fileId: f._id, name: f.originalName, size: f.size })),
                createdAt: new Date().toISOString(),
            },
        ]);
        setSending(true);

        try {
            const token = getAccessToken();
            const response = await fetch(`/api/v1/conversations/agent/${botId}/messages/stream`, {
                method: "POST",
                credentials: "include",
                headers: {
                    "Content-Type": "application/json",
                    "X-Requested-With": "GreatBot-Client",
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({
                    content: text,
                    attachmentIds: currentAttachments.map((f) => f._id),
                }),
            });

            if (!response.ok || !response.body) {
                const errJson = await response.json().catch(() => ({}));
                throw new Error(errJson.error || `Request failed (${response.status})`);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            let finalPayload = null;

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });

                const frames = buffer.split("\n\n");
                buffer = frames.pop() || "";

                for (const frame of frames) {
                    const eventMatch = frame.match(/^event:\s*(.+)$/m);
                    const dataMatch = frame.match(/^data:\s*(.+)$/m);
                    if (!eventMatch || !dataMatch) continue;
                    const eventName = eventMatch[1].trim();
                    const payload = JSON.parse(dataMatch[1]);

                    if (eventName === "chunk") {
                        setStreamText((prev) => prev + (payload.delta || ""));
                    } else if (eventName === "status") {
                        setStreamStatus(payload.message || "Reasoning...");
                    } else if (eventName === "tool") {
                        setStreamStatus(`${payload.toolName}: ${payload.summary || payload.status}`);
                    } else if (eventName === "error") {
                        throw new Error(payload.error || "Streaming error");
                    } else if (eventName === "done") {
                        finalPayload = payload;
                    }
                }
            }

            if (finalPayload) {
                setMessages((prev) => [
                    ...prev.filter((m) => m._id !== optimisticId),
                    finalPayload.userMessage,
                    finalPayload.assistantMessage,
                ]);
                if (finalPayload.approval) {
                    setPendingApprovals((prev) => [finalPayload.approval, ...prev]);
                }
            } else {
                await loadChat(searchQuery);
            }
        } catch (err) {
            toast.error(err.message || "Failed to send message.");
            setMessages((prev) => prev.filter((m) => m._id !== optimisticId));
            setInput(text);
            setAttachedFiles(currentAttachments);
        } finally {
            setSending(false);
            setStreamText("");
            setStreamStatus("");
        }
    };

    const handleEscalateToTask = async () => {
        const text = input.trim();
        if (!text) {
            toast.error("Enter an objective in the message box to launch as a background task.");
            return;
        }
        setEscalating(true);
        try {
            const { data } = await api.post(`/conversations/agent/${botId}/escalate-task`, { objective: text });
            setInput("");
            toast.success("Launched as a background task!");
            navigate(`/tasks/${data.task._id}`);
        } catch (err) {
            toast.error(err.message || "Failed to launch task.");
        } finally {
            setEscalating(false);
        }
    };

    const handleApproval = async (approvalId, decision) => {
        try {
            await api.post(`/approvals/${approvalId}/${decision}`, {});
            toast.success(decision === "approve" ? "Approved — background task resumed" : "Action rejected");
            setPendingApprovals((prev) => prev.filter((a) => a._id !== approvalId));
            refreshCounters();
        } catch (err) {
            toast.error(err.message || "Failed to process approval.");
        }
    };

    const handleClear = async () => {
        try {
            await api.delete(`/conversations/agent/${botId}/messages`);
            setMessages([]);
            setShowClearConfirm(false);
            toast.success("Conversation cleared");
        } catch (err) {
            toast.error(err.message || "Failed to clear chat.");
        }
    };

    if (loading) {
        return (
            <AppLayout title="Chat with Agent">
                <LoadingState message="Loading conversation..." />
            </AppLayout>
        );
    }

    return (
        <AppLayout
            title={bot ? `Chat with ${bot.name}` : "Chat"}
            subtitle="Streaming responses, persistent history, file attachments, memory recall, and background task launch"
            actions={
                <div className="flex items-center gap-2">
                    <div className="relative hidden sm:block">
                        <Search className="size-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search history..."
                            aria-label="Search conversation history"
                            className="h-8 pl-8 pr-3 text-xs bg-zinc-900 border border-zinc-800 rounded-xl text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600 w-44"
                        />
                    </div>
                    <Link to="/bots">
                        <Button variant="outline" size="sm">
                            <ArrowLeft className="size-3.5" />
                            Agents
                        </Button>
                    </Link>
                    {messages.length > 0 && (
                        <Button variant="outline" size="sm" onClick={() => setShowClearConfirm(true)}>
                            <Trash2 className="size-3.5" />
                            Clear
                        </Button>
                    )}
                </div>
            }
        >
            <div className="mx-auto flex flex-col h-[calc(100vh-10rem)] overflow-hidden">
                {pendingApprovals.length > 0 && (
                    <div className="mb-3 space-y-2">
                        {pendingApprovals.map((app) => (
                            <div key={app._id} className="p-3 rounded-xl bg-amber-950/25 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex items-center gap-2 min-w-0">
                                    <ShieldAlert className="size-4 text-amber-400 shrink-0" />
                                    <span className="text-amber-100 truncate">
                                        Approval required for <strong className="font-mono">{app.toolName}</strong>
                                    </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <Link to={`/tasks/${app.taskId}`}>
                                        <Button variant="ghost" size="sm">Inspect</Button>
                                    </Link>
                                    <Button variant="outline" size="sm" onClick={() => handleApproval(app._id, "reject")}>
                                        <X className="size-3.5" /> Reject
                                    </Button>
                                    <Button size="sm" onClick={() => handleApproval(app._id, "approve")}>
                                        <Check className="size-3.5" /> Approve
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* Messages */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
                    {messages.length === 0 ? (
                        <div className="h-full flex items-center justify-center">
                            <EmptyState
                                icon={MessageSquare}
                                title={searchQuery ? "No matching messages" : `Start chatting with ${bot?.name || "your agent"}`}
                                description={
                                    searchQuery
                                        ? `No messages matched "${searchQuery}".`
                                        : "Messages persist across sessions, support file attachments, draw on long-term memory, and can launch background tasks."
                                }
                            />
                        </div>
                    ) : (
                        messages.map((msg, idx) => (
                            <div key={msg._id || idx} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                                <div
                                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                                        msg.role === "user"
                                            ? "bg-zinc-800 text-zinc-100 border border-zinc-700/70"
                                            : "bg-zinc-900 border border-zinc-800 text-zinc-100"
                                    }`}
                                >
                                    {msg.role === "assistant" && (
                                        <div className="flex items-center gap-1.5 mb-1.5 text-xs font-semibold text-zinc-400">
                                            <BotAvatar name={bot?.avatar} className="size-3.5" />
                                            <span>{bot?.name}</span>
                                            {msg.memoryRefs?.length > 0 && (
                                                <span className="ml-2 inline-flex items-center gap-1 text-[10px] font-normal text-blue-300 bg-blue-500/10 px-1.5 py-0.5 rounded">
                                                    <Brain className="size-2.5" />
                                                    {msg.memoryRefs.length} memories
                                                </span>
                                            )}
                                        </div>
                                    )}

                                    {msg.role === "assistant" ? (
                                        <Markdown content={msg.content} />
                                    ) : (
                                        <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                                    )}

                                    {msg.attachments?.length > 0 && (
                                        <div className="mt-2 flex flex-wrap gap-1.5">
                                            {msg.attachments.map((att, aIdx) => (
                                                <span key={att.fileId || aIdx} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-950/70 border border-zinc-700 text-[11px] text-zinc-300">
                                                    <Paperclip className="size-3" />
                                                    {att.name}
                                                </span>
                                            ))}
                                        </div>
                                    )}

                                    {msg.toolCalls?.length > 0 && (
                                        <div className="mt-3 pt-2.5 border-t border-zinc-800 space-y-1">
                                            {msg.toolCalls.map((tc, tIdx) => (
                                                <div key={tIdx} className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                                                    <Wrench className="size-3 shrink-0" />
                                                    <span className="font-medium text-zinc-200">{tc.toolName}:</span>
                                                    <span className="truncate">{tc.summary}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {msg.generatedFiles?.length > 0 && (
                                        <div className="mt-3 pt-2.5 border-t border-zinc-800 space-y-2">
                                            {msg.generatedFiles.map((file) => (
                                                <button
                                                    key={file.fileId}
                                                    type="button"
                                                    onClick={() => downloadAuthenticatedFile(file.fileId, file.name)}
                                                    className="w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800 hover:bg-zinc-800/70 text-xs transition cursor-pointer"
                                                >
                                                    <span className="flex items-center gap-2 truncate font-medium text-zinc-200">
                                                        <FileText className="size-3.5 text-zinc-400" />
                                                        {file.name} ({formatBytes(file.size)})
                                                    </span>
                                                    <Download className="size-3.5 text-zinc-400 shrink-0" />
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))
                    )}

                    {sending && (
                        <div className="flex justify-start">
                            <div className="max-w-[85%] bg-zinc-900 border border-zinc-800 rounded-2xl px-4 py-3 text-sm text-zinc-200 space-y-1.5">
                                <div className="flex items-center gap-2 text-xs text-zinc-400">
                                    <Loader2 className="size-3.5 animate-spin text-blue-400" />
                                    <span>{streamStatus || `${bot?.name} is responding...`}</span>
                                </div>
                                {streamText && <Markdown content={streamText} />}
                            </div>
                        </div>
                    )}
                    <div ref={bottomRef} />
                </div>

                {/* Attached Files Preview Strip */}
                {attachedFiles.length > 0 && (
                    <div className="px-3 py-2 border-t border-zinc-800 bg-zinc-950/80 flex flex-wrap gap-2">
                        {attachedFiles.map((f) => (
                            <span key={f._id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-800 text-zinc-200 text-xs">
                                <Paperclip className="size-3 text-blue-400" />
                                {f.originalName}
                                <button
                                    type="button"
                                    onClick={() => setAttachedFiles((prev) => prev.filter((item) => item._id !== f._id))}
                                    aria-label={`Remove attachment ${f.originalName}`}
                                    className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                                >
                                    <X className="size-3" />
                                </button>
                            </span>
                        ))}
                    </div>
                )}

                {/* Composer */}
                <form onSubmit={handleSend} className="p-3 border-t border-zinc-800 bg-zinc-900/60 flex items-center gap-2">
                    <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={handleAttachUpload}
                        aria-label="Attach file to message"
                    />
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => fileInputRef.current?.click()}
                        loading={uploadingAttachment}
                        title="Attach file"
                        aria-label="Attach file"
                    >
                        <Paperclip className="size-4" />
                    </Button>
                    <input
                        type="text"
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder={`Message ${bot?.name || "agent"} or enter a background objective...`}
                        disabled={sending || escalating}
                        className="flex-1 h-10 px-3.5 text-sm bg-zinc-950 border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 rounded-xl focus:outline-none focus:border-zinc-600"
                    />
                    <Button
                        type="button"
                        variant="outline"
                        disabled={!input.trim() || sending || escalating}
                        loading={escalating}
                        onClick={handleEscalateToTask}
                        title="Launch as autonomous background task"
                    >
                        <Play className="size-3.5" />
                        <span className="hidden sm:inline">Run Task</span>
                    </Button>
                    <Button type="submit" disabled={!input.trim() || sending || escalating}>
                        <Send className="size-4" />
                        Send
                    </Button>
                </form>
            </div>

            <ConfirmDialog
                open={showClearConfirm}
                onClose={() => setShowClearConfirm(false)}
                onConfirm={handleClear}
                title="Clear Chat History"
                description="Remove all messages from this persistent conversation? Long-term memories remain in your Memory workspace."
                confirmLabel="Clear Chat"
            />
        </AppLayout>
    );
}
