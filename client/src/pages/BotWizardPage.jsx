import { useState, useEffect } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Input, Select, Textarea } from "../components/ui/Input.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { BOT_AVATAR_OPTIONS, BotAvatar } from "../utils/botIcons.jsx";
import { BOT_TEMPLATES } from "../utils/botTemplates.js";
import { api } from "../services/api.js";

const DEFAULT_FORM = {
    name: "",
    description: "",
    avatar: "/character_1.png",
    instructions: "",
    modelConfig: {
        provider: "auto",
        model: "gemini-4-hydrogen",
        maxSteps: 10,
    },
    enabledTools: {
        webSearch: true,
        browserAutomation: false,
        apiRequests: false,
        reportGeneration: true,
        imageGeneration: false,
        memoryTools: true,
        integrations: false,
    },
    permissions: {
        http_mutate: "APPROVAL_REQUIRED",
        gmail_send: "APPROVAL_REQUIRED",
        github_create_issue: "APPROVAL_REQUIRED",
        delete_file: "APPROVAL_REQUIRED",
    },
    memoryConfig: {
        enabled: true,
        autoExtract: true,
        maxContextMemories: 8,
    },
    templateId: "",
};

const CAPABILITY_ITEMS = [
    { key: "webSearch", label: "Web Search", desc: "Search the public web for articles, facts, and source URLs." },
    { key: "browserAutomation", label: "Web Page Extraction", desc: "Open public websites safely and extract readable text content." },
    { key: "apiRequests", label: "HTTP API Requests", desc: "Execute SSRF-protected GET/POST/PUT/PATCH requests." },
    { key: "reportGeneration", label: "Files & Reports", desc: "Generate and persist downloadable MD, PDF, DOCX, CSV, HTML, and JSON files." },
    { key: "imageGeneration", label: "AI Image Generation", desc: "Generate visual assets via dedicated image adapters (OpenAI, Gemini, Stability)." },
    { key: "memoryTools", label: "Persistent Memory", desc: "Recall and store long-term semantic, episodic, and procedural facts." },
    { key: "integrations", label: "Connected Apps", desc: "Access connected Gmail, Calendar, Drive, and GitHub adapters." },
];

const PERMISSION_TOOLS = [
    { name: "web_search", label: "Web Search" },
    { name: "web_research", label: "Multi-Source Web Research" },
    { name: "http_get", label: "HTTP GET" },
    { name: "http_mutate", label: "HTTP POST/PUT/PATCH" },
    { name: "generate_report", label: "Generate File/Report" },
    { name: "generate_image", label: "Generate AI Image" },
    { name: "delete_file", label: "Delete File" },
    { name: "gmail_send", label: "Send Email (Gmail)" },
    { name: "github_create_issue", label: "Create GitHub Issue" },
];

export function BotWizardPage() {
    const { id: editId } = useParams();
    const isEdit = Boolean(editId);
    const [searchParams] = useSearchParams();
    const templateParam = searchParams.get("template");
    const navigate = useNavigate();

    const [step, setStep] = useState(1);
    const [form, setForm] = useState(DEFAULT_FORM);
    const [loading, setLoading] = useState(isEdit);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!isEdit) return;
        api.get(`/agents/${editId}`)
            .then(({ data }) => {
                const a = data.agent;
                setForm({
                    ...DEFAULT_FORM,
                    ...a,
                    modelConfig: { ...DEFAULT_FORM.modelConfig, ...(a.modelConfig || {}) },
                    enabledTools: { ...DEFAULT_FORM.enabledTools, ...(a.enabledTools || {}) },
                    permissions: { ...DEFAULT_FORM.permissions, ...(a.permissions || {}) },
                    memoryConfig: { ...DEFAULT_FORM.memoryConfig, ...(a.memoryConfig || {}) },
                });
            })
            .catch((err) => {
                toast.error(err.message || "Agent not found.");
                navigate("/bots");
            })
            .finally(() => setLoading(false));
    }, [editId, isEdit, navigate]);

    useEffect(() => {
        if (!isEdit && templateParam) {
            const found = BOT_TEMPLATES.find((t) => t.id === templateParam);
            if (found) {
                setForm((prev) => ({
                    ...prev,
                    ...found,
                    enabledTools: { ...DEFAULT_FORM.enabledTools, ...(found.enabledTools || {}) },
                    templateId: found.id,
                }));
            }
        }
    }, [isEdit, templateParam]);

    const applyTemplate = (tpl) => {
        setForm((prev) => ({
            ...prev,
            name: tpl.name,
            description: tpl.description,
            avatar: tpl.avatar,
            instructions: tpl.instructions,
            enabledTools: { ...DEFAULT_FORM.enabledTools, ...(tpl.enabledTools || {}) },
            templateId: tpl.id,
        }));
        toast.success(`Loaded "${tpl.name}" template`);
    };

    const handleNext = () => {
        if (step === 1 && !form.name.trim()) {
            toast.error("Please enter an agent name.");
            return;
        }
        setStep(2);
    };

    const handleSave = async () => {
        if (!form.name.trim()) {
            toast.error("Agent name is required.");
            setStep(1);
            return;
        }
        setSaving(true);
        try {
            const payload = {
                name: form.name.trim(),
                description: form.description,
                avatar: form.avatar,
                instructions: form.instructions,
                templateId: form.templateId || "",
                modelConfig: {
                    provider: form.modelConfig.provider,
                    model: form.modelConfig.model,
                    maxSteps: Number(form.modelConfig.maxSteps) || 10,
                },
                enabledTools: form.enabledTools,
                permissions: form.permissions,
                memoryConfig: form.memoryConfig,
            };

            if (isEdit) {
                await api.patch(`/agents/${editId}`, payload);
                toast.success(`Updated "${payload.name}"`);
            } else {
                await api.post("/agents", payload);
                toast.success(`Created "${payload.name}"`);
            }
            navigate("/bots");
        } catch (err) {
            toast.error(err.message || "Failed to save agent.");
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <AppLayout title="Edit Agent">
                <LoadingState message="Loading agent configuration..." />
            </AppLayout>
        );
    }

    return (
        <AppLayout
            title={isEdit ? `Edit ${form.name || "Agent"}` : "Create New Agent"}
            subtitle="Configure instructions, model routing, tool capabilities, and safety permissions."
            actions={
                <Button variant="outline" size="sm" onClick={() => navigate("/bots")}>
                    <ArrowLeft className="size-3.5" />
                    Back to Agents
                </Button>
            }
        >
            <div className="max-w-3xl mx-auto space-y-6">
                {!isEdit && BOT_TEMPLATES.length > 0 && (
                    <Card>
                        <h2 className="text-xs mb-4 uppercase text-zinc-400">Start from a Template</h2>
                        <div className="flex flex-wrap gap-2">
                            {BOT_TEMPLATES.map((tpl) => (
                                <button
                                    key={tpl.id}
                                    type="button"
                                    onClick={() => applyTemplate(tpl)}
                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[13px] border transition-colors cursor-pointer ${
                                        form.templateId === tpl.id
                                            ? "bg-blue-500/15 border-blue-500/40 text-blue-300"
                                            : "bg-zinc-950/60 text-zinc-300 border-zinc-800 hover:bg-zinc-800"
                                    }`}
                                >
                                    <BotAvatar name={tpl.avatar} className="size-5.5" />
                                    <span>{tpl.name}</span>
                                </button>
                            ))}
                        </div>
                    </Card>
                )}

                <div className="grid grid-cols-2 gap-3">
                    {[
                        { num: 1, title: "Identity & Instructions" },
                        { num: 2, title: "Tools, Model & Safety" },
                    ].map((s) => (
                        <button
                            key={s.num}
                            type="button"
                            onClick={() => {
                                if (s.num < step || form.name.trim()) setStep(s.num);
                            }}
                            className={`flex items-center gap-2.5 p-3 rounded-full border text-left transition-colors cursor-pointer ${
                                step === s.num
                                    ? "bg-zinc-900 border-blue-500 text-zinc-100"
                                    : step > s.num
                                    ? "bg-zinc-900 border-zinc-700 text-zinc-300"
                                    : "bg-zinc-950/50 border-zinc-800/80 text-zinc-500"
                            }`}
                        >
                            <span
                                className={`size-5.5 rounded-full text-[13px] flex items-center justify-center shrink-0 ${
                                    step === s.num ? "bg-blue-600 text-white" : step > s.num ? "bg-blue-500/20 text-blue-400" : "bg-zinc-800 text-zinc-400"
                                }`}
                            >
                                {step > s.num ? <Check className="size-3.5" /> : s.num}
                            </span>
                            <span className="text-[13px] truncate">{s.title}</span>
                        </button>
                    ))}
                </div>

                <Card>
                    {step === 1 && (
                        <div className="space-y-4">
                            <Input label="Agent Name *" placeholder="e.g. Market Research Agent" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                            <Input label="Description" placeholder="What does this agent specialize in?" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />

                            <div>
                                <label className="block text-[13px] text-zinc-300 mb-2">Avatar Character</label>
                                <div className="flex flex-wrap gap-2.5">
                                    {BOT_AVATAR_OPTIONS.map(({ id: iconId, label, image }) => (
                                        <button
                                            key={iconId}
                                            type="button"
                                            onClick={() => setForm({ ...form, avatar: iconId })}
                                            title={label}
                                            className={`size-14 rounded-full border p-1.5 flex items-center justify-center transition-all cursor-pointer ${
                                                form.avatar === iconId ? "bg-blue-500/15 border-blue-500/50" : "bg-zinc-950/60 border-zinc-800 hover:border-zinc-700 hover:bg-zinc-800"
                                            }`}
                                        >
                                            <img src={image} alt={label} className="size-full object-cover" />
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <Textarea
                                label="Custom System Instructions"
                                rows={6}
                                placeholder="Define how the agent should plan, use tools, format outputs, and store memories..."
                                value={form.instructions}
                                onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                            />
                        </div>
                    )}

                    {step === 2 && (
                        <div className="space-y-6">
                            {/* Model Configuration */}
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <Select
                                    label="AI Provider"
                                    value={form.modelConfig.provider}
                                    onChange={(e) => setForm({ ...form, modelConfig: { ...form.modelConfig, provider: e.target.value } })}
                                >
                                    <option value="auto">Auto (Best Configured)</option>
                                    <option value="gemini">Gemini</option>
                                    <option value="groq">Groq</option>
                                    <option value="openai">OpenAI</option>
                                    <option value="anthropic">Anthropic</option>
                                </Select>
                                <Input
                                    label="Model"
                                    value={form.modelConfig.model}
                                    onChange={(e) => setForm({ ...form, modelConfig: { ...form.modelConfig, model: e.target.value } })}
                                />
                                <Input
                                    label="Max Steps"
                                    type="number"
                                    min={1}
                                    max={20}
                                    value={form.modelConfig.maxSteps}
                                    onChange={(e) => setForm({ ...form, modelConfig: { ...form.modelConfig, maxSteps: Number(e.target.value) } })}
                                />
                            </div>

                            {/* Capabilities */}
                            <div>
                                <h3 className="text-[13px] text-zinc-300 mb-3">Enabled Capabilities</h3>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {CAPABILITY_ITEMS.map((item) => {
                                        const checked = Boolean(form.enabledTools[item.key]);
                                        return (
                                            <label
                                                key={item.key}
                                                className={`flex items-start gap-3 p-3.5 border cursor-pointer transition-colors rounded-xl ${
                                                    checked ? "bg-zinc-800/80 border-zinc-600" : "bg-zinc-950/50 border-zinc-800 hover:bg-zinc-800/40"
                                                }`}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={checked}
                                                    onChange={(e) =>
                                                        setForm({
                                                            ...form,
                                                            enabledTools: { ...form.enabledTools, [item.key]: e.target.checked },
                                                        })
                                                    }
                                                    className="mt-0.5 accent-blue-500"
                                                />
                                                <div>
                                                    <p className="text-xs font-medium text-zinc-200">{item.label}</p>
                                                    <p className="text-[11px] text-zinc-400 mt-0.5">{item.desc}</p>
                                                </div>
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Per-tool safety permissions */}
                            <div>
                                <h3 className="text-[13px] text-zinc-300 mb-2">Tool Permission Policies</h3>
                                <p className="text-xs text-zinc-500 mb-3">Control which actions run automatically vs. require explicit human approval.</p>
                                <div className="space-y-2">
                                    {PERMISSION_TOOLS.map((t) => (
                                        <div key={t.name} className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-zinc-950/60 border border-zinc-800">
                                            <div>
                                                <p className="text-xs font-medium text-zinc-200">{t.label}</p>
                                                <p className="text-[11px] text-zinc-500 font-mono">{t.name}</p>
                                            </div>
                                            <select
                                                aria-label={`Permission for ${t.label}`}
                                                value={form.permissions[t.name] || (["http_mutate", "delete_file", "gmail_send", "github_create_issue"].includes(t.name) ? "APPROVAL_REQUIRED" : "ALLOW")}
                                                onChange={(e) =>
                                                    setForm({
                                                        ...form,
                                                        permissions: { ...form.permissions, [t.name]: e.target.value },
                                                    })
                                                }
                                                className="h-8 px-2.5 text-xs bg-zinc-900 border border-zinc-700 rounded-lg text-zinc-100"
                                            >
                                                <option value="ALLOW">Allow Automatically</option>
                                                <option value="APPROVAL_REQUIRED">Approval Required</option>
                                                <option value="DENY">Deny</option>
                                            </select>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="flex items-center justify-between mt-6 pt-4 border-t border-zinc-800">
                        <Button variant="outline" onClick={() => (step === 1 ? navigate("/bots") : setStep(1))}>
                            {step === 1 ? "Cancel" : "Previous"}
                        </Button>

                        {step === 1 ? (
                            <Button onClick={handleNext}>
                                Next Step
                                <ArrowRight className="size-3.5" />
                            </Button>
                        ) : (
                            <Button onClick={handleSave} loading={saving}>
                                <Check className="size-3.5" />
                                {isEdit ? "Save Changes" : "Create Agent"}
                            </Button>
                        )}
                    </div>
                </Card>
            </div>
        </AppLayout>
    );
}
