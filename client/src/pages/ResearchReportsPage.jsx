import { useState, useEffect, useCallback } from "react";
import {
    FileText,
    Plus,
    Download,
    Eye,
    Pencil,
    Trash2,
    Search,
    Folder,
    ExternalLink,
    Tag,
} from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Input, Select, Textarea } from "../components/ui/Input.jsx";
import { Modal, ConfirmDialog } from "../components/ui/Modal.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { Markdown } from "../components/ui/Markdown.jsx";
import { formatBytes, formatDate } from "../utils/botIcons.jsx";
import { api, downloadAuthenticatedFile } from "../services/api.js";
import { useSocket } from "../context/SocketContext.jsx";

const FORMATS = ["all", "md", "pdf", "docx", "html", "csv", "json"];

export function ResearchReportsPage() {
    const { subscribe } = useSocket();
    const [reports, setReports] = useState([]);
    const [loading, setLoading] = useState(true);
    const [formatFilter, setFormatFilter] = useState("all");
    const [searchQuery, setSearchQuery] = useState("");

    // Create report modal
    const [showCreate, setShowCreate] = useState(false);
    const [title, setTitle] = useState("");
    const [format, setFormat] = useState("md");
    const [folder, setFolder] = useState("research");
    const [tagsInput, setTagsInput] = useState("");
    const [executiveSummary, setExecutiveSummary] = useState("");
    const [bodyContent, setBodyContent] = useState("");
    const [findingsInput, setFindingsInput] = useState("");
    const [conclusions, setConclusions] = useState("");
    const [referencesInput, setReferencesInput] = useState("");
    const [creating, setCreating] = useState(false);

    // Preview, Rename, Delete modals
    const [previewReport, setPreviewReport] = useState(null);
    const [editTarget, setEditTarget] = useState(null);
    const [editTitle, setEditTitle] = useState("");
    const [editFolder, setEditFolder] = useState("");
    const [editTags, setEditTags] = useState("");
    const [savingEdit, setSavingEdit] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);

    const loadReports = useCallback(async () => {
        try {
            const params = new URLSearchParams();
            if (formatFilter !== "all") params.set("format", formatFilter);
            if (searchQuery.trim()) params.set("q", searchQuery.trim());
            const { data } = await api.get(`/reports?${params.toString()}`);
            setReports(data.reports || []);
        } catch (err) {
            toast.error(err.message || "Failed to load reports.");
        } finally {
            setLoading(false);
        }
    }, [formatFilter, searchQuery]);

    useEffect(() => {
        const timer = setTimeout(loadReports, searchQuery ? 200 : 0);
        return () => clearTimeout(timer);
    }, [loadReports, searchQuery]);

    useEffect(() => {
        return subscribe("report:created", () => loadReports());
    }, [subscribe, loadReports]);

    const handleCreate = async (e) => {
        e.preventDefault();
        if (!title.trim()) {
            toast.error("Report title is required.");
            return;
        }
        setCreating(true);
        try {
            const findings = findingsInput
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean);
            const references = referencesInput
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean);
            const tags = tagsInput
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);

            const { data } = await api.post("/reports", {
                title: title.trim(),
                format,
                folder: folder.trim() || "research",
                tags,
                executiveSummary: executiveSummary.trim(),
                sections: bodyContent.trim()
                    ? [{ heading: "Detailed Analysis", content: bodyContent.trim() }]
                    : [],
                findings,
                references,
                conclusions: conclusions.trim(),
            });

            setShowCreate(false);
            setTitle("");
            setExecutiveSummary("");
            setBodyContent("");
            setFindingsInput("");
            setConclusions("");
            setReferencesInput("");
            setTagsInput("");
            toast.success(`${format.toUpperCase()} report generated!`);
            setPreviewReport(data.report);
            loadReports();
        } catch (err) {
            toast.error(err.message || "Failed to generate report.");
        } finally {
            setCreating(false);
        }
    };

    const openEdit = (rep) => {
        setEditTarget(rep);
        setEditTitle(rep.title || "");
        setEditFolder(rep.folder || "research");
        setEditTags((rep.tags || []).join(", "));
    };

    const handleSaveEdit = async (e) => {
        e.preventDefault();
        if (!editTarget || !editTitle.trim()) return;
        setSavingEdit(true);
        try {
            await api.patch(`/reports/${editTarget._id}`, {
                title: editTitle.trim(),
                folder: editFolder.trim() || "research",
                tags: editTags.split(",").map((t) => t.trim()).filter(Boolean),
            });
            setEditTarget(null);
            toast.success("Report updated");
            loadReports();
        } catch (err) {
            toast.error(err.message || "Failed to update report.");
        } finally {
            setSavingEdit(false);
        }
    };

    const handleDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/reports/${deleteTarget._id}`);
            setReports((prev) => prev.filter((r) => r._id !== deleteTarget._id));
            setDeleteTarget(null);
            toast.success("Report deleted");
        } catch (err) {
            toast.error(err.message || "Failed to delete report.");
        } finally {
            setDeleting(false);
        }
    };

    const handleDownload = async (rep) => {
        if (!rep.file?._id) {
            toast.error("No downloadable file attached to this report.");
            return;
        }
        try {
            await downloadAuthenticatedFile(rep.file._id, rep.file.originalName);
        } catch (err) {
            toast.error(err.message || "Download failed.");
        }
    };

    return (
        <AppLayout
            title="Research & Reports"
            subtitle="Structured multi-format reports (Markdown, PDF, DOCX, HTML, CSV, JSON) with source citations."
            actions={
                <Button size="sm" onClick={() => setShowCreate(true)}>
                    <Plus className="size-3.5" />
                    New Report
                </Button>
            }
        >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                <div className="flex flex-wrap items-center gap-1.5">
                    {FORMATS.map((fmt) => (
                        <button
                            key={fmt}
                            type="button"
                            onClick={() => setFormatFilter(fmt)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-medium uppercase transition-colors cursor-pointer ${
                                formatFilter === fmt
                                    ? "bg-zinc-100 text-zinc-950"
                                    : "bg-zinc-900 text-zinc-400 border border-zinc-800 hover:bg-zinc-800 hover:text-zinc-200"
                            }`}
                        >
                            {fmt}
                        </button>
                    ))}
                </div>
                <div className="w-full sm:w-64">
                    <Input
                        icon={Search}
                        placeholder="Search reports or tags..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                    />
                </div>
            </div>

            {loading ? (
                <LoadingState message="Loading research reports..." />
            ) : reports.length === 0 ? (
                <EmptyState
                    icon={FileText}
                    title="No structured reports yet"
                    description="Create a structured report in Markdown, PDF, DOCX, HTML, CSV, or JSON—or ask an agent to generate one during a task."
                    action={
                        <Button size="sm" onClick={() => setShowCreate(true)}>
                            <Plus className="size-3.5" />
                            Create Report
                        </Button>
                    }
                />
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {reports.map((rep) => (
                        <Card key={rep._id} className="flex flex-col justify-between gap-4">
                            <div className="space-y-2.5">
                                <div className="flex items-start justify-between gap-2">
                                    <h3 className="text-sm font-semibold text-zinc-100 leading-snug line-clamp-2">{rep.title}</h3>
                                    <span className="px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-300 border border-blue-500/30 text-[11px] font-semibold uppercase shrink-0">
                                        {rep.format}
                                    </span>
                                </div>

                                <p className="text-xs text-zinc-400 line-clamp-3 leading-relaxed">
                                    {rep.executiveSummary || rep.conclusions || "Structured report ready for preview and export."}
                                </p>

                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                                    <span className="inline-flex items-center gap-1">
                                        <Folder className="size-3" />
                                        {rep.folder || "research"}
                                    </span>
                                    <span>·</span>
                                    <span>{rep.file ? formatBytes(rep.file.size) : "—"}</span>
                                    <span>·</span>
                                    <span>{formatDate(rep.createdAt)}</span>
                                </div>

                                {rep.tags?.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                        {rep.tags.map((t) => (
                                            <span key={t} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px]">
                                                <Tag className="size-2.5" />
                                                {t}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className="flex items-center justify-between gap-1.5 pt-3 border-t border-zinc-800">
                                <div className="flex items-center gap-1.5">
                                    <Button variant="outline" size="sm" onClick={() => setPreviewReport(rep)}>
                                        <Eye className="size-3.5" />
                                        Preview
                                    </Button>
                                    <Button variant="outline" size="sm" onClick={() => handleDownload(rep)}>
                                        <Download className="size-3.5" />
                                        Export
                                    </Button>
                                </div>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => openEdit(rep)}
                                        aria-label={`Rename ${rep.title}`}
                                        title="Rename & organize"
                                        className="p-1.5 text-zinc-400 hover:text-zinc-100 rounded-full hover:bg-zinc-800 transition cursor-pointer"
                                    >
                                        <Pencil className="size-3.5" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setDeleteTarget(rep)}
                                        aria-label={`Delete ${rep.title}`}
                                        title="Delete report"
                                        className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-full hover:bg-rose-500/10 transition cursor-pointer"
                                    >
                                        <Trash2 className="size-3.5" />
                                    </button>
                                </div>
                            </div>
                        </Card>
                    ))}
                </div>
            )}

            {/* Create Structured Report Modal */}
            <Modal
                open={showCreate}
                onClose={() => setShowCreate(false)}
                title="Generate Structured Report"
                description="Export a structured report in Markdown, PDF, DOCX, HTML, CSV, or JSON."
                size="lg"
            >
                <form onSubmit={handleCreate} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-2">
                            <Input
                                label="Report Title *"
                                placeholder="e.g. Q3 Competitive Landscape Briefing"
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                                required
                            />
                        </div>
                        <Select label="Export Format *" value={format} onChange={(e) => setFormat(e.target.value)}>
                            <option value="md">Markdown (.md)</option>
                            <option value="pdf">PDF Document (.pdf)</option>
                            <option value="docx">Word Document (.docx)</option>
                            <option value="html">HTML Report (.html)</option>
                            <option value="csv">CSV Table (.csv)</option>
                            <option value="json">Structured JSON (.json)</option>
                        </Select>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Input label="Folder" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="research" />
                        <Input label="Tags (comma-separated)" value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} placeholder="strategy, market, q3" />
                    </div>

                    <Textarea
                        label="Executive Summary"
                        rows={2}
                        placeholder="High-level summary of findings and recommendations..."
                        value={executiveSummary}
                        onChange={(e) => setExecutiveSummary(e.target.value)}
                    />

                    <Textarea
                        label="Detailed Analysis"
                        rows={4}
                        placeholder="Main body sections, comparisons, and supporting data..."
                        value={bodyContent}
                        onChange={(e) => setBodyContent(e.target.value)}
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Textarea
                            label="Key Findings (one per line)"
                            rows={3}
                            placeholder="Finding 1&#10;Finding 2"
                            value={findingsInput}
                            onChange={(e) => setFindingsInput(e.target.value)}
                        />
                        <Textarea
                            label="Source Citations / URLs (one per line)"
                            rows={3}
                            placeholder="https://example.com/source-1"
                            value={referencesInput}
                            onChange={(e) => setReferencesInput(e.target.value)}
                        />
                    </div>

                    <Textarea
                        label="Conclusions"
                        rows={2}
                        placeholder="Actionable next steps and conclusions..."
                        value={conclusions}
                        onChange={(e) => setConclusions(e.target.value)}
                    />

                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setShowCreate(false)} disabled={creating}>
                            Cancel
                        </Button>
                        <Button type="submit" loading={creating}>
                            Generate {format.toUpperCase()} Report
                        </Button>
                    </div>
                </form>
            </Modal>

            {/* Preview Modal */}
            <Modal
                open={Boolean(previewReport)}
                onClose={() => setPreviewReport(null)}
                title={previewReport?.title || "Report Preview"}
                description={previewReport ? `${previewReport.format.toUpperCase()} · Folder: ${previewReport.folder || "research"}` : ""}
                size="lg"
            >
                {previewReport && (
                    <div className="space-y-4">
                        <div className="max-h-[55vh] overflow-y-auto p-4 rounded-xl bg-zinc-950 border border-zinc-800">
                            <Markdown content={previewReport.markdownPreview || previewReport.executiveSummary || ""} />
                        </div>
                        {previewReport.references?.length > 0 && (
                            <div className="p-3 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-1.5">
                                <p className="text-xs font-semibold text-zinc-300">Sources &amp; Citations</p>
                                <ul className="space-y-1 text-xs text-blue-300">
                                    {previewReport.references.map((ref, idx) => {
                                        const label = typeof ref === "string" ? ref : ref.title || ref.url;
                                        const href = typeof ref === "string" ? ref : ref.url;
                                        const isHttp = /^https?:\/\//i.test(String(href || ""));
                                        return (
                                            <li key={idx} className="truncate">
                                                {isHttp ? (
                                                    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
                                                        {label}
                                                        <ExternalLink className="size-3" />
                                                    </a>
                                                ) : (
                                                    <span className="text-zinc-400">{label}</span>
                                                )}
                                            </li>
                                        );
                                    })}
                                </ul>
                            </div>
                        )}
                        <div className="flex justify-end gap-2">
                            <Button variant="outline" onClick={() => setPreviewReport(null)}>
                                Close
                            </Button>
                            {previewReport.file?._id && (
                                <Button onClick={() => handleDownload(previewReport)}>
                                    <Download className="size-3.5" />
                                    Download {previewReport.format.toUpperCase()}
                                </Button>
                            )}
                        </div>
                    </div>
                )}
            </Modal>

            {/* Rename & Organize Modal */}
            <Modal
                open={Boolean(editTarget)}
                onClose={() => setEditTarget(null)}
                title="Rename & Organize Report"
                description="Update the report title, folder, and tags."
            >
                <form onSubmit={handleSaveEdit} className="space-y-4">
                    <Input label="Title *" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
                    <Input label="Folder" value={editFolder} onChange={(e) => setEditFolder(e.target.value)} />
                    <Input label="Tags (comma-separated)" value={editTags} onChange={(e) => setEditTags(e.target.value)} />
                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setEditTarget(null)} disabled={savingEdit}>
                            Cancel
                        </Button>
                        <Button type="submit" loading={savingEdit}>
                            Save Changes
                        </Button>
                    </div>
                </form>
            </Modal>

            <ConfirmDialog
                open={Boolean(deleteTarget)}
                onClose={() => setDeleteTarget(null)}
                onConfirm={handleDelete}
                loading={deleting}
                title="Delete Report"
                description={`Permanently delete "${deleteTarget?.title}" and its exported file?`}
                confirmLabel="Delete Report"
            />
        </AppLayout>
    );
}
