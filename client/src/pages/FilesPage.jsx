import { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import {
    FolderOpen,
    Download,
    Trash2,
    FileText,
    Upload,
    Image as ImageIcon,
    Eye,
    Pencil,
    Search,
    Sparkles,
} from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Table } from "../components/ui/Table.jsx";
import { Input, Select, Textarea } from "../components/ui/Input.jsx";
import { EmptyState } from "../components/ui/EmptyState.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { Modal, ConfirmDialog } from "../components/ui/Modal.jsx";
import { Markdown } from "../components/ui/Markdown.jsx";
import { formatBytes, formatDate } from "../utils/botIcons.jsx";
import { api, downloadAuthenticatedFile } from "../services/api.js";
import { useSocket } from "../context/SocketContext.jsx";

const CATEGORY_FILTERS = [
    { key: "all", label: "All Files" },
    { key: "image", label: "Images" },
    { key: "report", label: "Reports" },
    { key: "upload", label: "Uploads" },
    { key: "document", label: "Documents" },
];

export function FilesPage() {
    const { subscribe } = useSocket();
    const fileInputRef = useRef(null);
    const [files, setFiles] = useState([]);
    const [categoryFilter, setCategoryFilter] = useState("all");
    const [searchQuery, setSearchQuery] = useState("");
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);

    // Preview modal
    const [previewData, setPreviewData] = useState(null);
    const [previewLoading, setPreviewLoading] = useState(false);

    // Rename & Organize modal
    const [editTarget, setEditTarget] = useState(null);
    const [editName, setEditName] = useState("");
    const [editFolder, setEditFolder] = useState("");
    const [editTags, setEditTags] = useState("");
    const [savingEdit, setSavingEdit] = useState(false);

    // Generate Image modal
    const [showImageGen, setShowImageGen] = useState(false);
    const [imagePrompt, setImagePrompt] = useState("");
    const [imageProvider, setImageProvider] = useState("auto");
    const [imageModel, setImageModel] = useState("");
    const [imageSize, setImageSize] = useState("1024x1024");
    const [imageProviders, setImageProviders] = useState([]);
    const [generatingImage, setGeneratingImage] = useState(false);

    // Delete confirm
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);

    const loadFiles = useCallback(async () => {
        try {
            const params = new URLSearchParams();
            if (categoryFilter !== "all") params.set("category", categoryFilter);
            if (searchQuery.trim()) params.set("q", searchQuery.trim());
            const { data } = await api.get(`/files?${params.toString()}`);
            setFiles(data.files || []);
        } catch (err) {
            toast.error(err.message || "Failed to load files.");
        } finally {
            setLoading(false);
        }
    }, [categoryFilter, searchQuery]);

    useEffect(() => {
        const timer = setTimeout(loadFiles, searchQuery ? 200 : 0);
        return () => clearTimeout(timer);
    }, [loadFiles, searchQuery]);

    useEffect(() => {
        return subscribe("file:created", () => loadFiles());
    }, [subscribe, loadFiles]);

    useEffect(() => {
        api.get("/models")
            .then(({ data }) => setImageProviders(data.imageProviders || []))
            .catch(() => {});
    }, []);

    const handleUploadChange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setUploading(true);
        try {
            const formData = new FormData();
            formData.append("file", file);
            formData.append("folder", "uploads");
            await api.post("/files/upload", formData, {
                headers: { "Content-Type": "multipart/form-data" },
            });
            toast.success(`Uploaded "${file.name}"`);
            loadFiles();
        } catch (err) {
            toast.error(err.message || "Upload failed.");
        } finally {
            setUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    };

    const handleGenerateImage = async (e) => {
        e.preventDefault();
        if (!imagePrompt.trim()) return;
        setGeneratingImage(true);
        try {
            const { data } = await api.post("/files/generate-image", {
                prompt: imagePrompt.trim(),
                provider: imageProvider,
                model: imageModel || undefined,
                size: imageSize,
            });
            setShowImageGen(false);
            setImagePrompt("");
            toast.success(`Generated image "${data.file.originalName}"`);
            loadFiles();
        } catch (err) {
            toast.error(err.message || "Image generation failed.");
        } finally {
            setGeneratingImage(false);
        }
    };

    const openPreview = async (row) => {
        setPreviewLoading(true);
        setPreviewData({ record: row, previewType: "loading" });
        try {
            const { data } = await api.get(`/files/${row._id}/preview`);
            setPreviewData(data);
        } catch (err) {
            toast.error(err.message || "Unable to preview file.");
            setPreviewData(null);
        } finally {
            setPreviewLoading(false);
        }
    };

    const openEdit = (row) => {
        setEditTarget(row);
        setEditName(row.originalName || "");
        setEditFolder(row.folder || "general");
        setEditTags((row.tags || []).join(", "));
    };

    const handleSaveEdit = async (e) => {
        e.preventDefault();
        if (!editTarget || !editName.trim()) return;
        setSavingEdit(true);
        try {
            await api.patch(`/files/${editTarget._id}`, {
                originalName: editName.trim(),
                folder: editFolder.trim() || "general",
                tags: editTags.split(",").map((s) => s.trim()).filter(Boolean),
            });
            setEditTarget(null);
            toast.success("File updated");
            loadFiles();
        } catch (err) {
            toast.error(err.message || "Failed to update file.");
        } finally {
            setSavingEdit(false);
        }
    };

    const handleDownload = async (row) => {
        try {
            await downloadAuthenticatedFile(row._id, row.originalName);
        } catch (err) {
            toast.error(err.message || "Failed to download file.");
        }
    };

    const handleDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/files/${deleteTarget._id}`);
            setFiles((prev) => prev.filter((f) => f._id !== deleteTarget._id));
            setDeleteTarget(null);
            toast.success("File deleted");
        } catch (err) {
            toast.error(err.message || "Failed to delete file.");
        } finally {
            setDeleting(false);
        }
    };

    const columns = [
        {
            key: "originalName",
            header: "File Name",
            render: (row) => (
                <div className="flex items-center gap-2.5 min-w-0">
                    {row.category === "image" ? (
                        <ImageIcon className="size-4 text-emerald-400 shrink-0" />
                    ) : (
                        <FileText className="size-4 text-zinc-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                        <p className="text-[13px] text-zinc-100 truncate">{row.originalName}</p>
                        <p className="text-[11px] text-zinc-500 truncate">
                            Folder: {row.folder || "general"}
                            {row.provider ? ` · ${row.provider}/${row.model}` : ""}
                        </p>
                    </div>
                </div>
            ),
        },
        {
            key: "format",
            header: "Format",
            render: (row) => (
                <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-200 border border-zinc-700/60 text-[11px] font-semibold uppercase">
                    {row.format}
                </span>
            ),
        },
        {
            key: "category",
            header: "Category",
            render: (row) => <span className="text-xs text-zinc-400 capitalize">{row.category || "document"}</span>,
        },
        {
            key: "size",
            header: "Size",
            render: (row) => <span className="text-xs text-zinc-400">{formatBytes(row.size)}</span>,
        },
        {
            key: "taskId",
            header: "Source",
            render: (row) =>
                row.taskId ? (
                    <Link to={`/tasks/${row.taskId._id}`} className="text-xs text-zinc-300 hover:text-zinc-100 hover:underline">
                        {row.taskId.title}
                    </Link>
                ) : (
                    <span className="text-xs text-zinc-500 capitalize">{String(row.sourceType || "direct").replace("_", " ")}</span>
                ),
        },
        {
            key: "createdAt",
            header: "Created",
            render: (row) => <span className="text-xs text-zinc-400">{formatDate(row.createdAt)}</span>,
        },
        {
            key: "actions",
            header: "",
            className: "text-right",
            render: (row) => (
                <div className="flex items-center justify-end gap-1">
                    <Button variant="outline" size="sm" onClick={() => openPreview(row)}>
                        <Eye className="size-3.5" />
                        Preview
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => handleDownload(row)}>
                        <Download className="size-3.5" />
                        Download
                    </Button>
                    <button
                        type="button"
                        onClick={() => openEdit(row)}
                        className="p-1.5 text-zinc-400 hover:text-zinc-100 rounded-full hover:bg-zinc-800 transition cursor-pointer"
                        title="Rename & organize"
                        aria-label={`Rename ${row.originalName}`}
                    >
                        <Pencil className="size-3.5" />
                    </button>
                    <button
                        type="button"
                        onClick={() => setDeleteTarget(row)}
                        className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-full hover:bg-rose-500/10 transition cursor-pointer"
                        title="Delete file"
                        aria-label={`Delete ${row.originalName}`}
                    >
                        <Trash2 className="size-3.5" />
                    </button>
                </div>
            ),
        },
    ];

    return (
        <AppLayout
            title="Files & Images"
            subtitle="Upload documents, generate AI images via dedicated image providers, preview assets, and manage agent deliverables."
            actions={
                <div className="flex items-center gap-2">
                    <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={handleUploadChange}
                        aria-label="Upload file"
                    />
                    <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} loading={uploading}>
                        <Upload className="size-3.5" />
                        Upload File
                    </Button>
                    <Button size="sm" onClick={() => setShowImageGen(true)}>
                        <Sparkles className="size-3.5" />
                        Generate Image
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                <div className="flex flex-wrap items-center gap-1.5">
                    {CATEGORY_FILTERS.map((cat) => (
                        <button
                            key={cat.key}
                            type="button"
                            onClick={() => setCategoryFilter(cat.key)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                                categoryFilter === cat.key
                                    ? "bg-zinc-100 text-zinc-950"
                                    : "bg-zinc-900 text-zinc-400 border border-zinc-800 hover:bg-zinc-800 hover:text-zinc-200"
                            }`}
                        >
                            {cat.label}
                        </button>
                    ))}
                </div>
                <div className="w-full sm:w-64">
                    <Input
                        icon={Search}
                        placeholder="Search files, folders, tags..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                    />
                </div>
            </div>

            {loading ? (
                <LoadingState message="Loading files..." />
            ) : files.length === 0 ? (
                <EmptyState
                    icon={FolderOpen}
                    title="No files or images yet"
                    description="Upload a document, generate an AI image, or ask an agent to create a structured report."
                    action={
                        <div className="flex items-center gap-2">
                            <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                                <Upload className="size-3.5" />
                                Upload File
                            </Button>
                            <Button size="sm" onClick={() => setShowImageGen(true)}>
                                <Sparkles className="size-3.5" />
                                Generate Image
                            </Button>
                        </div>
                    }
                />
            ) : (
                <Table columns={columns} data={files} />
            )}

            {/* Generate Image Modal */}
            <Modal
                open={showImageGen}
                onClose={() => setShowImageGen(false)}
                title="Generate Image Asset"
                description="Uses dedicated server-side image generation adapters (never routed to text-only models)."
            >
                <form onSubmit={handleGenerateImage} className="space-y-4">
                    <Textarea
                        label="Image Prompt *"
                        rows={3}
                        placeholder="Describe the illustration, product visual, or diagram to generate..."
                        value={imagePrompt}
                        onChange={(e) => setImagePrompt(e.target.value)}
                        required
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Select label="Image Provider" value={imageProvider} onChange={(e) => setImageProvider(e.target.value)}>
                            <option value="auto">Auto (Configured Image Provider)</option>
                            {imageProviders.map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.name} {p.configured ? "(Configured)" : "(Not Configured)"}
                                </option>
                            ))}
                        </Select>
                        <Select label="Dimensions" value={imageSize} onChange={(e) => setImageSize(e.target.value)}>
                            <option value="1024x1024">Square (1024x1024)</option>
                            <option value="1536x1024">Landscape (1536x1024)</option>
                            <option value="1024x1536">Portrait (1024x1536)</option>
                        </Select>
                    </div>
                    <Input
                        label="Specific Image Model (Optional)"
                        placeholder="e.g. gpt-image-1, dall-e-3, gemini-3.1-flash-lite-image"
                        value={imageModel}
                        onChange={(e) => setImageModel(e.target.value)}
                    />
                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setShowImageGen(false)} disabled={generatingImage}>
                            Cancel
                        </Button>
                        <Button type="submit" loading={generatingImage}>
                            <Sparkles className="size-3.5" />
                            Generate Image
                        </Button>
                    </div>
                </form>
            </Modal>

            {/* Preview Modal */}
            <Modal
                open={Boolean(previewData)}
                onClose={() => setPreviewData(null)}
                title={previewData?.record?.originalName || "File Preview"}
                description={previewData?.record ? `${previewData.record.format?.toUpperCase()} · ${formatBytes(previewData.record.size)}` : ""}
                size="lg"
            >
                {previewLoading ? (
                    <LoadingState message="Loading preview..." />
                ) : previewData ? (
                    <div className="space-y-4">
                        {previewData.note && <p className="text-xs text-blue-300">{previewData.note}</p>}
                        {previewData.previewType === "image" && previewData.dataUrl ? (
                            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-center">
                                <img
                                    src={previewData.dataUrl}
                                    alt={previewData.record.originalName}
                                    className="max-h-[55vh] rounded-lg object-contain"
                                />
                            </div>
                        ) : previewData.previewType === "markdown" ? (
                            <div className="max-h-[55vh] overflow-y-auto p-4 rounded-xl bg-zinc-950 border border-zinc-800">
                                <Markdown content={previewData.text || ""} />
                            </div>
                        ) : (
                            <pre className="max-h-[55vh] overflow-auto p-4 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 whitespace-pre-wrap">
                                {previewData.text || ""}
                            </pre>
                        )}
                        <div className="flex justify-end gap-2">
                            <Button variant="outline" onClick={() => setPreviewData(null)}>
                                Close
                            </Button>
                            <Button onClick={() => handleDownload(previewData.record)}>
                                <Download className="size-3.5" />
                                Download
                            </Button>
                        </div>
                    </div>
                ) : null}
            </Modal>

            {/* Rename & Organize Modal */}
            <Modal open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title="Rename & Organize File">
                <form onSubmit={handleSaveEdit} className="space-y-4">
                    <Input label="File Name *" value={editName} onChange={(e) => setEditName(e.target.value)} required />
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
                title="Delete File"
                description={`Permanently delete "${deleteTarget?.originalName}"?`}
                confirmLabel="Delete File"
            />
        </AppLayout>
    );
}
