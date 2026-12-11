import { useEffect, useState, useCallback } from "react";
import { Brain, Plus, Search, Pencil, Trash2, Sparkles, Tag } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Input, Textarea, Select } from "../components/ui/Input.jsx";
import { Modal, ConfirmDialog } from "../components/ui/Modal.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { api } from "../services/api.js";

const CATEGORIES = [
    { id: "all", label: "All Memories" },
    { id: "semantic", label: "Semantic (Facts)" },
    { id: "episodic", label: "Episodic (Events)" },
    { id: "procedural", label: "Procedural (Workflows)" },
    { id: "working", label: "Working (Context)" },
];

const CATEGORY_STYLES = {
    semantic: "bg-blue-500/10 text-blue-300 border-blue-500/20",
    episodic: "bg-violet-500/10 text-violet-300 border-violet-500/20",
    procedural: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
    working: "bg-amber-500/10 text-amber-300 border-amber-500/20",
};

const EMPTY_FORM = {
    category: "semantic",
    content: "",
    importance: 0.75,
    confidence: 0.9,
    relatedEntities: "",
};

export function MemoryPage() {
    const [memories, setMemories] = useState([]);
    const [loading, setLoading] = useState(true);
    const [category, setCategory] = useState("all");
    const [searchQuery, setSearchQuery] = useState("");
    const [modalOpen, setModalOpen] = useState(false);
    const [editing, setEditing] = useState(null);
    const [form, setForm] = useState(EMPTY_FORM);
    const [saving, setSaving] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);

    const fetchMemories = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (category !== "all") params.set("category", category);
            if (searchQuery.trim()) params.set("q", searchQuery.trim());
            const { data } = await api.get(`/memories?${params.toString()}`);
            setMemories(data.memories || []);
        } catch (err) {
            toast.error(err.message || "Failed to load memories");
        } finally {
            setLoading(false);
        }
    }, [category, searchQuery]);

    useEffect(() => {
        const timer = setTimeout(fetchMemories, searchQuery ? 250 : 0);
        return () => clearTimeout(timer);
    }, [fetchMemories, searchQuery]);

    const openCreate = () => {
        setEditing(null);
        setForm(EMPTY_FORM);
        setModalOpen(true);
    };

    const openEdit = (memory) => {
        setEditing(memory);
        setForm({
            category: memory.category || "semantic",
            content: memory.content || "",
            importance: typeof memory.importance === "number" ? memory.importance : 0.75,
            confidence: typeof memory.confidence === "number" ? memory.confidence : 0.9,
            relatedEntities: Array.isArray(memory.relatedEntities) ? memory.relatedEntities.join(", ") : "",
        });
        setModalOpen(true);
    };

    const handleSave = async (e) => {
        e.preventDefault();
        if (form.content.trim().length < 3) {
            toast.error("Memory content must be at least 3 characters.");
            return;
        }
        setSaving(true);
        try {
            const payload = {
                category: form.category,
                content: form.content.trim(),
                importance: Number(form.importance),
                confidence: Number(form.confidence),
                relatedEntities: form.relatedEntities
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .slice(0, 20),
            };
            if (editing) {
                await api.patch(`/memories/${editing._id}`, payload);
                toast.success("Memory updated");
            } else {
                await api.post("/memories", payload);
                toast.success("Memory saved");
            }
            setModalOpen(false);
            fetchMemories();
        } catch (err) {
            toast.error(err.message || "Failed to save memory");
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/memories/${deleteTarget._id}`);
            setMemories((prev) => prev.filter((m) => m._id !== deleteTarget._id));
            toast.success("Memory deleted");
            setDeleteTarget(null);
        } catch (err) {
            toast.error(err.message || "Failed to delete memory");
        } finally {
            setDeleting(false);
        }
    };

    return (
        <AppLayout
            title="Long-Term Memory"
            subtitle="Inspect, search, and manage what your autonomous agents remember across sessions."
            actions={
                <Button onClick={openCreate} size="sm">
                    <Plus className="size-4" />
                    Add Memory
                </Button>
            }
        >
            <div className="space-y-5">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {CATEGORIES.map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setCategory(tab.id)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
                                    category === tab.id
                                        ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                                        : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-100 hover:border-zinc-700"
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>
                    <div className="w-full md:w-72">
                        <Input
                            icon={Search}
                            placeholder="Semantic & keyword search..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                    </div>
                </div>

                {loading ? (
                    <LoadingState label="Retrieving memories..." />
                ) : memories.length === 0 ? (
                    <EmptyState
                        icon={Brain}
                        title={searchQuery ? "No matching memories" : "No memories stored yet"}
                        description={
                            searchQuery
                                ? "Try a broader query or switch memory categories."
                                : "Agents automatically extract useful facts and workflows from chats and tasks, or you can save memories manually."
                        }
                        action={
                            <Button onClick={openCreate}>
                                <Plus className="size-4" />
                                Add First Memory
                            </Button>
                        }
                    />
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {memories.map((mem) => (
                            <Card key={mem._id} className="flex flex-col justify-between gap-4 hover:border-zinc-700/80 transition">
                                <div className="space-y-3">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span
                                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border capitalize ${
                                                    CATEGORY_STYLES[mem.category] || CATEGORY_STYLES.semantic
                                                }`}
                                            >
                                                {mem.category}
                                            </span>
                                            <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                                                <Sparkles className="size-3 text-zinc-500" />
                                                Importance {Math.round((mem.importance ?? 0.5) * 100)}%
                                            </span>
                                            <span className="text-[11px] text-zinc-500 capitalize">
                                                via {mem.source || "manual"}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => openEdit(mem)}
                                                aria-label="Edit memory"
                                                className="p-1.5 text-zinc-400 hover:text-zinc-100 rounded-lg hover:bg-zinc-800 transition cursor-pointer"
                                            >
                                                <Pencil className="size-3.5" />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setDeleteTarget(mem)}
                                                aria-label="Delete memory"
                                                className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-lg hover:bg-zinc-800 transition cursor-pointer"
                                            >
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </div>
                                    </div>

                                    <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">{mem.content}</p>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-800/80 text-[11px] text-zinc-500">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {(mem.relatedEntities || []).slice(0, 4).map((tag) => (
                                            <span
                                                key={tag}
                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-400"
                                            >
                                                <Tag className="size-2.5" />
                                                {tag}
                                            </span>
                                        ))}
                                    </div>
                                    <span>
                                        Updated {mem.updatedAt ? new Date(mem.updatedAt).toLocaleDateString() : "recently"}
                                    </span>
                                </div>
                            </Card>
                        ))}
                    </div>
                )}
            </div>

            <Modal
                open={modalOpen}
                onClose={() => setModalOpen(false)}
                title={editing ? "Edit Memory" : "Save New Memory"}
                description="Persistent memories are retrieved automatically during agent planning and conversations."
            >
                <form onSubmit={handleSave} className="space-y-4">
                    <Select
                        label="Memory Category"
                        value={form.category}
                        onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                    >
                        <option value="semantic">Semantic — Facts & Preferences</option>
                        <option value="procedural">Procedural — Playbooks & Workflows</option>
                        <option value="episodic">Episodic — Past Outcomes & Decisions</option>
                        <option value="working">Working — Active Project Context</option>
                    </Select>

                    <Textarea
                        label="Memory Content"
                        rows={4}
                        placeholder="e.g., Always format executive briefings as 3 bullets followed by action items."
                        value={form.content}
                        onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
                        required
                    />

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                                Importance ({Math.round(form.importance * 100)}%)
                            </label>
                            <input
                                type="range"
                                min="0.1"
                                max="1"
                                step="0.05"
                                value={form.importance}
                                onChange={(e) => setForm((f) => ({ ...f, importance: Number(e.target.value) }))}
                                className="w-full accent-zinc-100 cursor-pointer"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                                Confidence ({Math.round(form.confidence * 100)}%)
                            </label>
                            <input
                                type="range"
                                min="0.1"
                                max="1"
                                step="0.05"
                                value={form.confidence}
                                onChange={(e) => setForm((f) => ({ ...f, confidence: Number(e.target.value) }))}
                                className="w-full accent-zinc-100 cursor-pointer"
                            />
                        </div>
                    </div>

                    <Input
                        label="Related Entities / Tags (comma-separated)"
                        placeholder="briefings, weekly-report, formatting"
                        value={form.relatedEntities}
                        onChange={(e) => setForm((f) => ({ ...f, relatedEntities: e.target.value }))}
                    />

                    <div className="flex items-center justify-end gap-2.5 pt-2">
                        <Button variant="outline" onClick={() => setModalOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" loading={saving}>
                            {editing ? "Save Changes" : "Save Memory"}
                        </Button>
                    </div>
                </form>
            </Modal>

            <ConfirmDialog
                open={Boolean(deleteTarget)}
                onClose={() => setDeleteTarget(null)}
                onConfirm={handleDelete}
                loading={deleting}
                title="Delete memory?"
                description="This removes the memory from agent recall permanently."
                confirmLabel="Delete Memory"
            />
        </AppLayout>
    );
}
