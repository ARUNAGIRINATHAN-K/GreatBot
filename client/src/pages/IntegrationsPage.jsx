import { useEffect, useState, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { Plug, RefreshCw, Unplug, Link2, ShieldCheck, AlertTriangle, Globe, Mail, Calendar, HardDrive, GitBranch } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Input } from "../components/ui/Input.jsx";
import { Modal, ConfirmDialog } from "../components/ui/Modal.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { api } from "../services/api.js";

const PROVIDER_ICONS = {
    gmail: Mail,
    google_calendar: Calendar,
    google_drive: HardDrive,
    github: GitBranch,
    http_api: Globe,
};

export function IntegrationsPage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [integrations, setIntegrations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [busyProvider, setBusyProvider] = useState(null);
    const [httpModalOpen, setHttpModalOpen] = useState(false);
    const [httpForm, setHttpForm] = useState({ baseUrl: "", headerName: "Authorization", token: "" });
    const [disconnectTarget, setDisconnectTarget] = useState(null);
    const [setupInfo, setSetupInfo] = useState(null);

    const loadIntegrations = useCallback(async () => {
        setLoading(true);
        try {
            const { data } = await api.get("/integrations");
            setIntegrations(data.integrations || []);
        } catch (err) {
            toast.error(err.message || "Failed to load integrations");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadIntegrations();
    }, [loadIntegrations]);

    useEffect(() => {
        if (searchParams.get("connected") === "1") {
            toast.success("Integration connected successfully");
            setSearchParams({}, { replace: true });
        } else if (searchParams.get("error")) {
            toast.error(searchParams.get("error"));
            setSearchParams({}, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    const handleConnect = async (integration) => {
        if (integration.provider === "http_api") {
            setHttpForm({
                baseUrl: integration.config?.baseUrl || "",
                headerName: integration.config?.headerName || "Authorization",
                token: "",
            });
            setHttpModalOpen(true);
            return;
        }

        setBusyProvider(integration.provider);
        try {
            const { data } = await api.post(`/integrations/${integration.provider}/connect`, {});
            if (data.mode === "oauth_redirect" && data.authorizationUrl) {
                window.location.assign(data.authorizationUrl);
                return;
            }
            if (data.mode === "needs_configuration") {
                setSetupInfo({
                    name: integration.name,
                    message: data.message,
                    requiredEnvVars: data.requiredEnvVars || integration.requiredEnvVars || [],
                });
                return;
            }
            await loadIntegrations();
        } catch (err) {
            toast.error(err.message || "Connection failed");
        } finally {
            setBusyProvider(null);
        }
    };

    const handleSaveHttpApi = async (e) => {
        e.preventDefault();
        setBusyProvider("http_api");
        try {
            await api.post("/integrations/http_api/connect", {
                baseUrl: httpForm.baseUrl.trim(),
                headerName: httpForm.headerName.trim() || "Authorization",
                token: httpForm.token.trim(),
            });
            toast.success("HTTP API integration saved & encrypted");
            setHttpModalOpen(false);
            loadIntegrations();
        } catch (err) {
            toast.error(err.message || "Failed to configure HTTP API");
        } finally {
            setBusyProvider(null);
        }
    };

    const handleTestHealth = async (provider) => {
        setBusyProvider(provider);
        try {
            const { data } = await api.post(`/integrations/${provider}/test`);
            if (data.health?.healthy) {
                toast.success(data.health.message);
            } else {
                toast.error(data.health?.message || "Integration health check failed");
            }
            loadIntegrations();
        } catch (err) {
            toast.error(err.message || "Health check failed");
        } finally {
            setBusyProvider(null);
        }
    };

    const handleDisconnect = async () => {
        if (!disconnectTarget) return;
        setBusyProvider(disconnectTarget.provider);
        try {
            await api.delete(`/integrations/${disconnectTarget.provider}`);
            toast.success(`${disconnectTarget.name} disconnected`);
            setDisconnectTarget(null);
            loadIntegrations();
        } catch (err) {
            toast.error(err.message || "Failed to disconnect");
        } finally {
            setBusyProvider(null);
        }
    };

    return (
        <AppLayout
            title="Connected Applications"
            subtitle="Authorize external tools with encrypted server-side credential storage and explicit approval boundaries."
            actions={
                <Button variant="outline" size="sm" onClick={loadIntegrations}>
                    <RefreshCw className="size-3.5" />
                    Refresh Status
                </Button>
            }
        >
            {loading ? (
                <LoadingState label="Checking integration status..." />
            ) : (
                <div className="space-y-6">
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 flex items-start gap-3">
                        <ShieldCheck className="size-5 text-emerald-400 shrink-0 mt-0.5" />
                        <div className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                            OAuth credentials are encrypted at rest with AES-256-GCM and never sent to the browser. Sensitive write actions (sending email, creating GitHub issues, or mutating HTTP APIs) pause for your approval by default.
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {integrations.map((item) => {
                            const Icon = PROVIDER_ICONS[item.provider] || Plug;
                            const isConnected = item.status === "connected";
                            return (
                                <Card key={item.provider} className="flex flex-col justify-between gap-5">
                                    <div className="space-y-3">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="flex items-center gap-3">
                                                <div className="size-10 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-center text-zinc-200">
                                                    <Icon className="size-5" />
                                                </div>
                                                <div>
                                                    <h3 className="text-sm sm:text-base font-medium text-zinc-100">{item.name}</h3>
                                                    <p className="text-[11px] text-zinc-500">{item.category}</p>
                                                </div>
                                            </div>
                                            <StatusBadge status={item.status} />
                                        </div>

                                        <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">{item.description}</p>

                                        {item.accountLabel && (
                                            <div className="text-xs text-zinc-300 bg-zinc-950/70 border border-zinc-800 rounded-xl px-3 py-2">
                                                Connected endpoint/account: <span className="font-mono text-zinc-100">{item.accountLabel}</span>
                                            </div>
                                        )}

                                        {!item.serverConfigured && item.requiredEnvVars?.length > 0 && (
                                            <div className="text-xs text-amber-300/90 bg-amber-500/5 border border-amber-500/20 rounded-xl px-3 py-2 flex items-start gap-2">
                                                <AlertTriangle className="size-4 shrink-0 mt-0.5 text-amber-400" />
                                                <div>
                                                    Configure server env vars to enable live OAuth:{" "}
                                                    <span className="font-mono text-[11px]">{item.requiredEnvVars.join(", ")}</span>
                                                </div>
                                            </div>
                                        )}

                                        {item.lastError && (
                                            <p className="text-xs text-rose-400">{item.lastError}</p>
                                        )}
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-800/80">
                                        <span className="text-[11px] text-zinc-500">
                                            {item.lastHealthCheckAt
                                                ? `Checked ${new Date(item.lastHealthCheckAt).toLocaleTimeString()}`
                                                : item.authType === "oauth2"
                                                ? "OAuth 2.0"
                                                : "REST Endpoint"}
                                        </span>
                                        <div className="flex items-center gap-2">
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                loading={busyProvider === item.provider}
                                                onClick={() => handleTestHealth(item.provider)}
                                            >
                                                Test Health
                                            </Button>
                                            {isConnected ? (
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => setDisconnectTarget(item)}
                                                    className="text-rose-400 hover:text-rose-300"
                                                >
                                                    <Unplug className="size-3.5" />
                                                    Disconnect
                                                </Button>
                                            ) : (
                                                <Button
                                                    size="sm"
                                                    loading={busyProvider === item.provider}
                                                    onClick={() => handleConnect(item)}
                                                >
                                                    <Link2 className="size-3.5" />
                                                    {item.provider === "http_api" ? "Configure" : "Connect"}
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                </Card>
                            );
                        })}
                    </div>
                </div>
            )}

            <Modal
                open={httpModalOpen}
                onClose={() => setHttpModalOpen(false)}
                title="Configure Generic HTTP API"
                description="Outbound requests are protected against private-network SSRF and credentials are encrypted at rest."
            >
                <form onSubmit={handleSaveHttpApi} className="space-y-4">
                    <Input
                        label="Base URL"
                        type="url"
                        placeholder="https://api.example.com/v1"
                        value={httpForm.baseUrl}
                        onChange={(e) => setHttpForm((f) => ({ ...f, baseUrl: e.target.value }))}
                        required
                    />
                    <Input
                        label="Auth Header Name"
                        placeholder="Authorization"
                        value={httpForm.headerName}
                        onChange={(e) => setHttpForm((f) => ({ ...f, headerName: e.target.value }))}
                    />
                    <Input
                        label="Bearer / Header Token (optional)"
                        type="password"
                        placeholder="Bearer ..."
                        helperText="Stored encrypted on the server and never returned to the browser."
                        value={httpForm.token}
                        onChange={(e) => setHttpForm((f) => ({ ...f, token: e.target.value }))}
                    />
                    <div className="flex items-center justify-end gap-2.5 pt-2">
                        <Button variant="outline" onClick={() => setHttpModalOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" loading={busyProvider === "http_api"}>
                            Save Connection
                        </Button>
                    </div>
                </form>
            </Modal>

            <Modal
                open={Boolean(setupInfo)}
                onClose={() => setSetupInfo(null)}
                title={`${setupInfo?.name || "Integration"} Setup Required`}
                description="OAuth app credentials must be provided in your server environment."
            >
                <div className="space-y-4 text-sm text-zinc-300">
                    <p>{setupInfo?.message}</p>
                    <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3.5 font-mono text-xs text-zinc-200 space-y-1">
                        {(setupInfo?.requiredEnvVars || []).map((v) => (
                            <div key={v}>{v}=&lt;your-value&gt;</div>
                        ))}
                    </div>
                    <p className="text-xs text-zinc-400">
                        After setting these environment variables and restarting the server, click Connect again to complete real OAuth authorization.
                    </p>
                    <div className="flex justify-end">
                        <Button onClick={() => setSetupInfo(null)}>Got It</Button>
                    </div>
                </div>
            </Modal>

            <ConfirmDialog
                open={Boolean(disconnectTarget)}
                onClose={() => setDisconnectTarget(null)}
                onConfirm={handleDisconnect}
                loading={busyProvider === disconnectTarget?.provider}
                title={`Disconnect ${disconnectTarget?.name || ""}?`}
                description="Stored encrypted tokens will be wiped immediately and agents will no longer access this integration."
                confirmLabel="Disconnect"
            />
        </AppLayout>
    );
}
