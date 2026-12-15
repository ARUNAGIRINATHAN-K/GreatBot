import { env } from "../../config/env.js";

function createOpenAICompatProvider({ name, baseUrl, getApiKey, defaultModel, isCompatibleModel }) {
    return {
        name,

        isConfigured() {
            return Boolean(getApiKey());
        },

        async generate({ model, systemInstruction, messages, tools = [] }) {
            const apiKey = getApiKey();
            if (!apiKey) {
                throw new Error(`${name.toUpperCase()}_API_KEY is not configured on the server.`);
            }

            const resolvedModel = model && (!isCompatibleModel || isCompatibleModel(model)) ? model : defaultModel;
            const apiMessages = [];
            if (systemInstruction) {
                apiMessages.push({ role: "system", content: systemInstruction });
            }
            for (const m of messages) {
                if (m.role === "assistant" && m.toolCalls?.length) {
                    apiMessages.push({
                        role: "assistant",
                        content: m.content || null,
                        tool_calls: m.toolCalls.map((tc) => ({
                            id: tc.id,
                            type: "function",
                            function: { name: tc.name, arguments: JSON.stringify(tc.args || {}) },
                        })),
                    });
                } else if (m.role === "tool") {
                    apiMessages.push({
                        role: "tool",
                        tool_call_id: m.toolCallId || "call_0",
                        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
                    });
                } else {
                    apiMessages.push({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "") });
                }
            }

            const body = {
                model: resolvedModel,
                messages: apiMessages,
            };

            if (tools.length > 0) {
                body.tools = tools.map((t) => ({
                    type: "function",
                    function: {
                        name: t.name,
                        description: t.description,
                        parameters: t.parameters || { type: "object", properties: {} },
                    },
                }));
                body.tool_choice = "auto";
            }

            const res = await fetch(`${baseUrl}/chat/completions`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(45_000),
            });

            if (!res.ok) {
                const errText = await res.text();
                throw new Error(`${name} API error (${res.status}): ${errText.slice(0, 200)}`);
            }

            const data = await res.json();
            const choice = data.choices?.[0]?.message || {};
            const toolCalls = (choice.tool_calls || []).map((tc, idx) => {
                let args = {};
                try {
                    args = JSON.parse(tc.function?.arguments || "{}");
                } catch {
                    args = {};
                }
                return {
                    id: tc.id || `call_${Date.now()}_${idx}`,
                    name: tc.function?.name || "",
                    args,
                };
            });

            return {
                provider: name,
                model: resolvedModel,
                text: choice.content || "",
                toolCalls,
                tokenUsage: {
                    inputTokens: data.usage?.prompt_tokens || 0,
                    outputTokens: data.usage?.completion_tokens || 0,
                    totalTokens: data.usage?.total_tokens || 0,
                },
            };
        },
    };
}

export const groqProvider = createOpenAICompatProvider({
    name: "groq",
    baseUrl: "https://api.groq.com/openai/v1",
    getApiKey: () => env.groqApiKey,
    defaultModel: env.groqModel,
    isCompatibleModel: (m) => {
        const lower = String(m || "").toLowerCase();
        return !lower.startsWith("gemini-") && !lower.startsWith("claude-") && !lower.startsWith("gpt-");
    },
});

export const openaiProvider = createOpenAICompatProvider({
    name: "openai",
    baseUrl: "https://api.openai.com/v1",
    getApiKey: () => env.openaiApiKey,
    defaultModel: env.openaiModel,
    isCompatibleModel: (m) => {
        const lower = String(m || "").toLowerCase();
        return lower.startsWith("gpt-") || lower.startsWith("o1") || lower.startsWith("o3") || lower.startsWith("o4");
    },
});
