import {
    CheckIcon,
    Clock,
    Loader2,
    XCircle,
    Ban,
    ShieldAlert,
    PauseCircle,
    Moon,
    Sparkles,
    MessageCircleQuestion,
} from "lucide-react";

const STATUS_MAP = {
    idle: { label: "Idle", classes: "bg-zinc-800 text-zinc-300 border-zinc-700", Icon: Clock },
    queued: { label: "Queued", classes: "bg-zinc-800 text-zinc-200 border-zinc-700", Icon: Clock },
    pending: { label: "Pending", classes: "bg-zinc-800 text-zinc-300 border-zinc-700", Icon: Clock },
    planning: { label: "Planning", classes: "bg-indigo-500/10 text-indigo-300 border-indigo-500/20", Icon: Sparkles },
    running: { label: "Running", classes: "bg-blue-500/10 text-blue-400 border-blue-500/20", Icon: Loader2, spin: true },
    waiting_approval: { label: "Needs Approval", classes: "bg-amber-500/10 text-amber-300 border-amber-500/30", Icon: ShieldAlert },
    waiting_input: { label: "Waiting Input", classes: "bg-amber-500/10 text-amber-300 border-amber-500/30", Icon: MessageCircleQuestion },
    sleeping: { label: "Sleeping", classes: "bg-violet-500/10 text-violet-300 border-violet-500/20", Icon: Moon },
    paused: { label: "Paused", classes: "bg-zinc-800 text-amber-300 border-zinc-700", Icon: PauseCircle },
    completed: { label: "Completed", classes: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20", Icon: CheckIcon },
    approved: { label: "Approved", classes: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20", Icon: CheckIcon },
    active: { label: "Active", classes: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20", Icon: CheckIcon },
    connected: { label: "Connected", classes: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20", Icon: CheckIcon },
    disconnected: { label: "Disconnected", classes: "bg-zinc-800 text-zinc-400 border-zinc-700", Icon: Clock },
    needs_configuration: { label: "Config Needed", classes: "bg-amber-500/10 text-amber-300 border-amber-500/25", Icon: ShieldAlert },
    blocked: { label: "Blocked", classes: "bg-amber-500/15 text-amber-300 border-amber-500/35", Icon: ShieldAlert },
    failed: { label: "Failed", classes: "bg-rose-500/10 text-rose-400 border-rose-500/20", Icon: XCircle },
    rejected: { label: "Rejected", classes: "bg-rose-500/10 text-rose-400 border-rose-500/20", Icon: XCircle },
    error: { label: "Error", classes: "bg-rose-500/10 text-rose-400 border-rose-500/20", Icon: XCircle },
    expired: { label: "Expired", classes: "bg-zinc-800 text-zinc-400 border-zinc-700", Icon: Clock },
    cancelled: { label: "Cancelled", classes: "bg-zinc-800 text-zinc-400 border-zinc-700", Icon: Ban },
};

export function StatusBadge({ status }) {
    const config = STATUS_MAP[status] || STATUS_MAP.pending;
    const Icon = config.Icon;
    return (
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap ${config.classes}`}>
            <Icon className={`size-3 shrink-0 ${config.spin ? "animate-spin" : ""}`} />
            <span>{config.label}</span>
        </span>
    );
}
