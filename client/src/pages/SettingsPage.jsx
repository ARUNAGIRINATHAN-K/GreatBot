import { useEffect, useState } from "react";
import { Save, Shield, Cpu, Bell, Lock, CheckCircle2, CircleSlash } from "lucide-react";
import toast from "react-hot-toast";
import { AppLayout } from "../components/layout/AppLayout.jsx";
import { Card, CardHeader } from "../components/ui/Card.jsx";
import { Button } from "../components/ui/Button.jsx";
import { Input, Select } from "../components/ui/Input.jsx";
import { LoadingState } from "../components/ui/LoadingState.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { api, setAccessToken } from "../services/api.js";

const POLICY_LABELS = {
    web_search: "Web Search",
    web_research: "Multi-Source Web Research",
    browser_navigate: "Browser Navigate",
    http_get: "HTTP GET",
    http_mutate: "HTTP Mutate (POST/PUT/PATCH)",
    generate_report: "Generate Report File",
    generate_image: "Generate AI Image",
    read_file: "Read Workspace File",
    delete_file: "Delete Workspace File",
    memory_recall: "Memory Recall",
    memory_save: "Memory Save",
    gmail_search: "Gmail Search",
    gmail_send: "Gmail Send",
    github_list_repos: "GitHub List Repos",
    github_create_issue: "GitHub Create Issue",
};

export function SettingsPage() {
    const { setUser } = useAuth();
    const [loading, setLoading] = useState(true);
    const [providers, setProviders] = useState([]);
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [prefs, setPrefs] = useState({
        defaultProvider: "auto",
        defaultModel: "gemini-4-hydrogen",
        timezone: "UTC",
        autoExtractMemory: true,
        minMemoryImportance: 0.4,
        notifyOnCompletion: true,
        notifyOnApproval: true,
        notifyOnFailure: true,
        defaultToolPolicies: {},
    });
    const [pwForm, setPwForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
    const [savingProfile, setSavingProfile] = useState(false);
    const [savingPrefs, setSavingPrefs] = useState(false);
    const [savingPw, setSavingPw] = useState(false);

    useEffect(() => {
        let mounted = true;
        api.get("/users/profile")
            .then(({ data }) => {
                if (!mounted) return;
                const u = data.user;
                setName(u?.name || "");
                setEmail(u?.email || "");
                setProviders(data.providers || []);
                setPrefs({
                    defaultProvider: u?.preferences?.defaultProvider || "auto",
                    defaultModel: u?.preferences?.defaultModel || "gemini-4-hydrogen",
                    timezone: u?.preferences?.timezone || "UTC",
                    autoExtractMemory: u?.preferences?.autoExtractMemory ?? true,
                    minMemoryImportance: u?.preferences?.minMemoryImportance ?? 0.4,
                    notifyOnCompletion: u?.preferences?.notifyOnCompletion ?? true,
                    notifyOnApproval: u?.preferences?.notifyOnApproval ?? true,
                    notifyOnFailure: u?.preferences?.notifyOnFailure ?? true,
                    defaultToolPolicies: {
                        ...(data.defaultToolPolicies || {}),
                        ...(u?.preferences?.defaultToolPolicies || {}),
                    },
                });
            })
            .catch((err) => toast.error(err.message || "Failed to load settings"))
            .finally(() => mounted && setLoading(false));
        return () => {
            mounted = false;
        };
    }, []);

    const handleSaveProfile = async (e) => {
        e.preventDefault();
        setSavingProfile(true);
        try {
            const { data } = await api.patch("/users/profile", { name: name.trim() });
            setUser(data.user);
            toast.success("Profile updated");
        } catch (err) {
            toast.error(err.message || "Failed to update profile");
        } finally {
            setSavingProfile(false);
        }
    };

    const handleSavePreferences = async (e) => {
        e.preventDefault();
        setSavingPrefs(true);
        try {
            const { data } = await api.patch("/users/preferences", {
                ...prefs,
                minMemoryImportance: Number(prefs.minMemoryImportance),
            });
            setUser(data.user);
            toast.success("Workspace preferences saved");
        } catch (err) {
            toast.error(err.message || "Failed to save preferences");
        } finally {
            setSavingPrefs(false);
        }
    };

    const handleChangePassword = async (e) => {
        e.preventDefault();
        if (pwForm.newPassword.length < 8) {
            toast.error("New password must be at least 8 characters.");
            return;
        }
        if (pwForm.newPassword !== pwForm.confirmPassword) {
            toast.error("New password and confirmation do not match.");
            return;
        }
        setSavingPw(true);
        try {
            const { data } = await api.post("/users/change-password", {
                currentPassword: pwForm.currentPassword,
                newPassword: pwForm.newPassword,
            });
            if (data?.accessToken) {
                setAccessToken(data.accessToken);
            }
            toast.success("Password updated");
            setPwForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
        } catch (err) {
            toast.error(err.message || "Failed to change password");
        } finally {
            setSavingPw(false);
        }
    };

    const updateToolPolicy = (toolName, value) => {
        setPrefs((prev) => ({
            ...prev,
            defaultToolPolicies: { ...prev.defaultToolPolicies, [toolName]: value },
        }));
    };

    if (loading) {
        return (
            <AppLayout title="Settings" subtitle="Configure workspace defaults, tool approvals, and account security.">
                <LoadingState label="Loading settings..." />
            </AppLayout>
        );
    }

    return (
        <AppLayout title="Settings" subtitle="Configure workspace defaults, AI model routing, memory policies, and account security.">
            <div className="max-w-4xl space-y-6">
                {/* Profile */}
                <Card>
                    <CardHeader title="Account Profile" description="Update your display name across workspace activity and notifications." className="mb-4" />
                    <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                        <Input label="Full Name" value={name} onChange={(e) => setName(e.target.value)} required />
                        <Input label="Email Address" value={email} disabled />
                        <div className="sm:col-span-2 flex justify-end">
                            <Button type="submit" size="sm" loading={savingProfile}>
                                <Save className="size-3.5" />
                                Update Profile
                            </Button>
                        </div>
                    </form>
                </Card>

                {/* AI Provider & Memory / Notification Preferences */}
                <form onSubmit={handleSavePreferences} className="space-y-6">
                    <Card>
                        <CardHeader
                            title="AI Model Routing & Server Providers"
                            description="Model credentials are managed strictly on the server via environment variables."
                            className="mb-4"
                        />
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mb-5">
                            {providers.map((p) => (
                                <div key={p.id} className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-1">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-medium text-zinc-100 flex items-center gap-1.5">
                                            <Cpu className="size-3.5 text-zinc-400" />
                                            {p.name}
                                        </span>
                                        {p.configured ? (
                                            <CheckCircle2 className="size-3.5 text-emerald-400 shrink-0" />
                                        ) : (
                                            <CircleSlash className="size-3.5 text-zinc-600 shrink-0" />
                                        )}
                                    </div>
                                    <p className="text-[11px] text-zinc-500">
                                        {p.configured ? `Ready (${p.defaultModel})` : "Not configured in server env"}
                                    </p>
                                </div>
                            ))}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <Select
                                label="Default Provider"
                                value={prefs.defaultProvider}
                                onChange={(e) => setPrefs((p) => ({ ...p, defaultProvider: e.target.value }))}
                            >
                                <option value="auto">Auto (First Configured)</option>
                                <option value="gemini">Google Gemini</option>
                                <option value="groq">Groq</option>
                                <option value="openai">OpenAI</option>
                                <option value="anthropic">Anthropic</option>
                            </Select>
                            <Input
                                label="Default Model"
                                value={prefs.defaultModel}
                                onChange={(e) => setPrefs((p) => ({ ...p, defaultModel: e.target.value }))}
                            />
                            <Input
                                label="Default Timezone"
                                value={prefs.timezone}
                                onChange={(e) => setPrefs((p) => ({ ...p, timezone: e.target.value }))}
                            />
                        </div>
                    </Card>

                    <Card>
                        <CardHeader
                            title="Memory & Proactive Notifications"
                            description="Control automatic memory extraction and when GreatBot alerts you."
                            className="mb-4"
                        />
                        <div className="space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <label className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={prefs.autoExtractMemory}
                                        onChange={(e) => setPrefs((p) => ({ ...p, autoExtractMemory: e.target.checked }))}
                                        className="mt-0.5 accent-zinc-100"
                                    />
                                    <div>
                                        <span className="text-sm text-zinc-200 block">Auto-extract long-term memories</span>
                                        <span className="text-xs text-zinc-500">Save durable facts and outcomes after chats and tasks.</span>
                                    </div>
                                </label>

                                <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
                                    <label className="block text-xs font-medium text-zinc-300 mb-2">
                                        Minimum Memory Importance ({Math.round(prefs.minMemoryImportance * 100)}%)
                                    </label>
                                    <input
                                        type="range"
                                        min="0.1"
                                        max="0.95"
                                        step="0.05"
                                        value={prefs.minMemoryImportance}
                                        onChange={(e) => setPrefs((p) => ({ ...p, minMemoryImportance: Number(e.target.value) }))}
                                        className="w-full accent-zinc-100 cursor-pointer"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                {[
                                    { key: "notifyOnApproval", label: "Approval Requests" },
                                    { key: "notifyOnCompletion", label: "Task Completed" },
                                    { key: "notifyOnFailure", label: "Task Failures" },
                                ].map((item) => (
                                    <label
                                        key={item.key}
                                        className="flex items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3.5 py-2.5 cursor-pointer text-sm text-zinc-200"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={Boolean(prefs[item.key])}
                                            onChange={(e) => setPrefs((p) => ({ ...p, [item.key]: e.target.checked }))}
                                            className="accent-zinc-100"
                                        />
                                        <Bell className="size-3.5 text-zinc-400" />
                                        <span>{item.label}</span>
                                    </label>
                                ))}
                            </div>
                        </div>
                    </Card>

                    <Card>
                        <CardHeader
                            title="Default Tool Permission Policies"
                            description="Set global defaults for autonomous tool execution unless overridden on a specific agent."
                            className="mb-4"
                        />
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {Object.keys(POLICY_LABELS).map((toolName) => (
                                <div
                                    key={toolName}
                                    className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3.5 py-2.5"
                                >
                                    <div className="min-w-0">
                                        <p className="text-xs font-medium text-zinc-200 truncate">{POLICY_LABELS[toolName]}</p>
                                        <p className="text-[11px] text-zinc-500 font-mono">{toolName}</p>
                                    </div>
                                    <select
                                        value={prefs.defaultToolPolicies[toolName] || "APPROVAL_REQUIRED"}
                                        onChange={(e) => updateToolPolicy(toolName, e.target.value)}
                                        className="h-8 px-2.5 text-xs bg-zinc-900 border border-zinc-700 rounded-lg text-zinc-100 focus:outline-none"
                                    >
                                        <option value="ALLOW">Allow</option>
                                        <option value="APPROVAL_REQUIRED">Ask Approval</option>
                                        <option value="DENY">Deny</option>
                                    </select>
                                </div>
                            ))}
                        </div>
                        <div className="flex justify-end mt-5">
                            <Button type="submit" loading={savingPrefs}>
                                <Shield className="size-4" />
                                Save Preferences & Policies
                            </Button>
                        </div>
                    </Card>
                </form>

                {/* Password */}
                <Card>
                    <CardHeader title="Change Password" description="Updating your password rotates active session tokens across other devices." className="mb-4" />
                    <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <Input
                            label="Current Password"
                            type="password"
                            value={pwForm.currentPassword}
                            onChange={(e) => setPwForm((f) => ({ ...f, currentPassword: e.target.value }))}
                            required
                        />
                        <Input
                            label="New Password"
                            type="password"
                            value={pwForm.newPassword}
                            onChange={(e) => setPwForm((f) => ({ ...f, newPassword: e.target.value }))}
                            required
                        />
                        <Input
                            label="Confirm New Password"
                            type="password"
                            value={pwForm.confirmPassword}
                            onChange={(e) => setPwForm((f) => ({ ...f, confirmPassword: e.target.value }))}
                            required
                        />
                        <div className="sm:col-span-3 flex justify-end">
                            <Button type="submit" variant="secondary" size="sm" loading={savingPw}>
                                <Lock className="size-3.5" />
                                Update Password
                            </Button>
                        </div>
                    </form>
                </Card>
            </div>
        </AppLayout>
    );
}
