import { useState, useEffect, useCallback } from "react";
import { Cpu, Image as ImageIcon, CheckCircle2, AlertCircle, Save, BarChart3 } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Select } from "../components/ui/Input.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { api } from "../services/api.js";

function formatContext(n) {
    if (!n) return "—";
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(0)}M tokens`;
    return `${Math.round(n / 1000)}K tokens`;
}

export function ModelsProvidersPage() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const [defaultProvider, setDefaultProvider] = useState("auto");
    const [defaultModel, setDefaultModel] = useState("gemini-4-hydrogen");
    const [defaultImageProvider, setDefaultImageProvider] = useState("auto");
    const [defaultImageModel, setDefaultImageModel] = useState("gpt-image-1");

    const loadRegistry = useCallback(async () => {
        try {
            const res = await api.get("/models");
            setData(res.data);
            setDefaultProvider(res.data.defaults?.defaultProvider || "auto");
            setDefaultModel(res.data.defaults?.defaultModel || "gemini-4-hydrogen");
            setDefaultImageProvider(res.data.defaults?.defaultImageProvider || "auto");
            setDefaultImageModel(res.data.defaults?.defaultImageModel || "gpt-image-1");
        } catch (err) {
            toast.error(err.message || "Failed to load model registry.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadRegistry();
    }, [loadRegistry]);

    const handleSaveDefaults = async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
            await api.patch("/models/defaults", {
                defaultProvider,
                defaultModel,
                defaultImageProvider,
                defaultImageModel,
            });
            toast.success("Default AI routing preferences saved");
            loadRegistry();
        } catch (err) {
            toast.error(err.message || "Failed to save defaults.");
        } finally {
            setSaving(false);
        }
    };

    if (loading || !data) {
        return (
            <AppLayout title="AI Models & Providers">
                <LoadingState message="Loading model registry..." />
            </AppLayout>
        );
    }

    return (
        <AppLayout
            title="AI Models & Providers"
            subtitle="Centralized registry separating text reasoning models from dedicated image generation adapters. Credentials stay strictly in server environment variables."
        >
            <div className="space-y-6">
                {/* Routing Defaults */}
                <Card>
                    <CardHeader
                        title="Workspace Default Routing"
                        description="Choose fallback defaults for agents that use Auto routing. Text and image generation are always routed to dedicated endpoints."
                    />
                    <form onSubmit={handleSaveDefaults} className="mt-4 space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            <Select
                                label="Default Text Provider"
                                value={defaultProvider}
                                onChange={(e) => setDefaultProvider(e.target.value)}
                            >
                                <option value="auto">Auto (Configured Fallback)</option>
                                {(data.textProviders || []).map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.name} {p.configured ? "" : "(Not Configured)"}
                                    </option>
                                ))}
                            </Select>

                            <Select
                                label="Default Text Model"
                                value={defaultModel}
                                onChange={(e) => setDefaultModel(e.target.value)}
                            >
                                {(data.textModels || []).map((m) => (
                                    <option key={m.modelId} value={m.modelId}>
                                        {m.displayName} ({m.providerName})
                                    </option>
                                ))}
                            </Select>

                            <Select
                                label="Default Image Provider"
                                value={defaultImageProvider}
                                onChange={(e) => setDefaultImageProvider(e.target.value)}
                            >
                                <option value="auto">Auto (Configured Fallback)</option>
                                {(data.imageProviders || []).map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.name} {p.configured ? "" : "(Not Configured)"}
                                    </option>
                                ))}
                            </Select>

                            <Select
                                label="Default Image Model"
                                value={defaultImageModel}
                                onChange={(e) => setDefaultImageModel(e.target.value)}
                            >
                                {(data.imageModels || []).map((m) => (
                                    <option key={m.modelId} value={m.modelId}>
                                        {m.displayName} ({m.providerName})
                                    </option>
                                ))}
                            </Select>
                        </div>
                        <div className="flex justify-end">
                            <Button type="submit" size="sm" loading={saving}>
                                <Save className="size-3.5" />
                                Save Routing Defaults
                            </Button>
                        </div>
                    </form>
                </Card>

                {/* Text Generation Models */}
                <div className="space-y-3">
                    <div className="flex items-center gap-2">
                        <Cpu className="size-4 text-blue-400" />
                        <h2 className="text-sm font-semibold text-zinc-100">Text &amp; Tool-Calling Providers</h2>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {(data.textProviders || []).map((prov) => (
                            <Card key={prov.id} className="space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <h3 className="text-sm font-semibold text-zinc-100">{prov.name}</h3>
                                        <p className="text-[11px] font-mono text-zinc-500">Server Env: {prov.envVar}</p>
                                    </div>
                                    {prov.configured ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium">
                                            <CheckCircle2 className="size-3" />
                                            Configured
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-400 border border-zinc-700 text-[11px] font-medium">
                                            <AlertCircle className="size-3" />
                                            Not Configured
                                        </span>
                                    )}
                                </div>

                                <div className="space-y-2">
                                    {(prov.models || []).map((m) => (
                                        <div key={m.modelId} className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800/80 text-xs space-y-1">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-medium text-zinc-100">{m.displayName}</span>
                                                <span className="text-[11px] text-zinc-500">{formatContext(m.contextLimit)}</span>
                                            </div>
                                            <p className="text-[11px] text-zinc-400">{m.recommendedFor}</p>
                                            <div className="flex flex-wrap gap-1 pt-1">
                                                {m.capabilities?.toolCalling && (
                                                    <span className="px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-300 text-[10px]">Tool Calling</span>
                                                )}
                                                {m.capabilities?.reasoning && (
                                                    <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px]">Reasoning</span>
                                                )}
                                                {m.capabilities?.structuredOutput && (
                                                    <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px]">Structured JSON</span>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        ))}
                    </div>
                </div>

                {/* Image Generation Models */}
                <div className="space-y-3">
                    <div className="flex items-center gap-2">
                        <ImageIcon className="size-4 text-emerald-400" />
                        <h2 className="text-sm font-semibold text-zinc-100">Dedicated Image Generation Providers</h2>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {(data.imageProviders || []).map((prov) => (
                            <Card key={prov.id} className="space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <h3 className="text-sm font-semibold text-zinc-100">{prov.name}</h3>
                                        <p className="text-[11px] font-mono text-zinc-500">Server Env: {prov.envVar}</p>
                                    </div>
                                    {prov.configured ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium">
                                            <CheckCircle2 className="size-3" />
                                            Configured
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-400 border border-zinc-700 text-[11px] font-medium">
                                            <AlertCircle className="size-3" />
                                            Not Configured
                                        </span>
                                    )}
                                </div>
                                <div className="space-y-2">
                                    {(prov.models || []).map((m) => (
                                        <div key={m.modelId} className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800/80 text-xs space-y-1">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-medium text-zinc-100">{m.displayName}</span>
                                                <span className="text-[10px] font-mono text-zinc-500">{m.modelId}</span>
                                            </div>
                                            <p className="text-[11px] text-zinc-400">{m.recommendedFor}</p>
                                            <div className="flex flex-wrap gap-1 pt-1">
                                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 text-[10px]">Image Generation</span>
                                                {m.capabilities?.imageEdit && (
                                                    <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px]">Image Edit</span>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        ))}
                    </div>
                </div>

                {/* Usage Telemetry */}
                <Card>
                    <CardHeader
                        title="Model Usage History"
                        description="Persisted request, token, and image counts recorded per provider and model."
                    />
                    {!data.usage || data.usage.length === 0 ? (
                        <div className="mt-4 p-6 rounded-xl bg-zinc-950 border border-zinc-800 text-center text-xs text-zinc-500 flex flex-col items-center gap-2">
                            <BarChart3 className="size-5 text-zinc-600" />
                            <span>No model requests recorded yet. Run a task, chat turn, or image generation to see live usage.</span>
                        </div>
                    ) : (
                        <div className="mt-4 overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead className="text-zinc-400 border-b border-zinc-800">
                                    <tr>
                                        <th className="py-2 pr-4 font-medium">Provider</th>
                                        <th className="py-2 pr-4 font-medium">Model</th>
                                        <th className="py-2 pr-4 font-medium">Modality</th>
                                        <th className="py-2 pr-4 font-medium">Requests</th>
                                        <th className="py-2 pr-4 font-medium">Tokens / Images</th>
                                        <th className="py-2 font-medium">Errors</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-800/70">
                                    {data.usage.map((u) => (
                                        <tr key={u._id} className="text-zinc-200">
                                            <td className="py-2.5 pr-4 font-mono">{u.providerId}</td>
                                            <td className="py-2.5 pr-4">{u.modelId}</td>
                                            <td className="py-2.5 pr-4 uppercase text-[11px] text-zinc-400">{u.modality}</td>
                                            <td className="py-2.5 pr-4">{u.requestCount}</td>
                                            <td className="py-2.5 pr-4">
                                                {u.modality === "image"
                                                    ? `${u.imagesGenerated || 0} images`
                                                    : `${(u.totalTokens || 0).toLocaleString()} tokens`}
                                            </td>
                                            <td className="py-2.5 text-rose-400">{u.errorCount || 0}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Card>
            </div>
        </AppLayout>
    );
}
