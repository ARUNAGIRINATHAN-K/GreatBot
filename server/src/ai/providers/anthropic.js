import { env } from "../../config/env.js";

export const anthropicProvider = {
    name: "anthropic",

    isConfigured() {
        return Boolean(env.anthropicApiKey);
    },

    async generate({ model, systemInstruction, messages, tools = [] }) {
        if (!env.anthropicApiKey) {
            throw new Error("ANTHROPIC_API_KEY is not configured on the server.");
        }

        const resolvedModel = model && model.startsWith("claude-") ? model : env.anthropicModel;
        const apiMessages = [];
        for (const m of messages) {
            if (m.role === "assistant" && m.toolCalls?.length) {
                const content = [];
                if (m.content) content.push({ type: "text", text: m.content });
                for (const tc of m.toolCalls) {
                    content.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.args || {} });
                }
                apiMessages.push({ role: "assistant", content });
            } else if (m.role === "tool") {
                apiMessages.push({
                    role: "user",
                    content: [{
                        type: "tool_result",
                        tool_use_id: m.toolCallId || "call_0",
                        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
                    }],
                });
            } else {
                apiMessages.push({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "") });
            }
        }

        const body = {
            model: resolvedModel,
            max_tokens: 4096,
            system: systemInstruction || "",
            messages: apiMessages,
        };

        if (tools.length > 0) {
            body.tools = tools.map((t) => ({
                name: t.name,
                description: t.description,
                input_schema: t.parameters || { type: "object", properties: {} },
            }));
        }

        const res = await fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "x-api-key": env.anthropicApiKey,
                "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(45_000),
        });

        if (!res.ok) {
            const errText = await res.text();
            throw new Error(`Anthropic API error (${res.status}): ${errText.slice(0, 200)}`);
        }

        const data = await res.json();
        const textBlocks = (data.content || []).filter((b) => b.type === "text").map((b) => b.text);
        const toolCalls = (data.content || [])
            .filter((b) => b.type === "tool_use")
            .map((b) => ({ id: b.id, name: b.name, args: b.input || {} }));

        return {
            provider: "anthropic",
            model: resolvedModel,
            text: textBlocks.join("\n"),
            toolCalls,
            tokenUsage: {
                inputTokens: data.usage?.input_tokens || 0,
                outputTokens: data.usage?.output_tokens || 0,
                totalTokens: (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0),
            },
        };
    },
};
