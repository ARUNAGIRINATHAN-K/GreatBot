import { GoogleGenAI, Type } from "@google/genai";
import { env } from "../../config/env.js";

let clientInstance = null;

function getClient() {
    if (!env.geminiApiKey) return null;
    if (!clientInstance) {
        clientInstance = new GoogleGenAI({
            apiKey: env.geminiApiKey,
            httpOptions: {
                headers: {
                    "User-Agent": "aistudio-build",
                },
            },
        });
    }
    return clientInstance;
}

function mapJsonType(t) {
    switch (String(t || "string").toLowerCase()) {
        case "number": return Type.NUMBER;
        case "integer": return Type.INTEGER;
        case "boolean": return Type.BOOLEAN;
        case "array": return Type.ARRAY;
        case "object": return Type.OBJECT;
        default: return Type.STRING;
    }
}

function toGeminiSchema(jsonSchema = {}) {
    const props = {};
    for (const [k, v] of Object.entries(jsonSchema.properties || {})) {
        const entry = {
            type: mapJsonType(v.type),
            description: v.description || "",
        };
        if (v.enum) entry.enum = v.enum;
        if (v.type === "array" && v.items) {
            entry.items = { type: mapJsonType(v.items.type) };
        }
        props[k] = entry;
    }
    return {
        type: Type.OBJECT,
        properties: Object.keys(props).length > 0 ? props : { input: { type: Type.STRING, description: "Optional input" } },
        ...(jsonSchema.required?.length ? { required: jsonSchema.required } : {}),
    };
}

function toGeminiContents(messages = []) {
    return messages.map((m) => {
        if (m.role === "assistant") {
            const parts = [];
            if (m.content) parts.push({ text: m.content });
            if (Array.isArray(m.toolCalls)) {
                for (const tc of m.toolCalls) {
                    parts.push({
                        functionCall: {
                            name: tc.name,
                            args: tc.args || {},
                        },
                    });
                }
            }
            return { role: "model", parts: parts.length ? parts : [{ text: " " }] };
        }
        if (m.role === "tool") {
            return {
                role: "user",
                parts: [
                    {
                        functionResponse: {
                            name: m.toolName || "tool",
                            response: { result: m.content },
                        },
                    },
                ],
            };
        }
        return { role: "user", parts: [{ text: String(m.content || "") }] };
    });
}

export const geminiProvider = {
    name: "gemini",

    isConfigured() {
        return Boolean(env.geminiApiKey);
    },

    async generate({ model, systemInstruction, messages, tools = [] }) {
        const ai = getClient();
        if (!ai) {
            throw new Error("GEMINI_API_KEY is not configured on the server.");
        }

        const resolvedModel = model && model.startsWith("gemini-") ? model : env.geminiModel;
        const config = {
            systemInstruction,
        };

        if (tools.length > 0) {
            config.tools = [
                {
                    functionDeclarations: tools.map((t) => ({
                        name: t.name,
                        description: t.description,
                        parameters: toGeminiSchema(t.parameters),
                    })),
                },
            ];
        }

        const response = await ai.models.generateContent({
            model: resolvedModel,
            contents: toGeminiContents(messages),
            config,
        });

        const toolCalls = (response.functionCalls || []).map((fc, idx) => ({
            id: fc.id || `call_${Date.now()}_${idx}`,
            name: fc.name,
            args: fc.args || {},
        }));

        const usage = response.usageMetadata || {};
        return {
            provider: "gemini",
            model: resolvedModel,
            text: response.text || "",
            toolCalls,
            tokenUsage: {
                inputTokens: usage.promptTokenCount || 0,
                outputTokens: usage.candidatesTokenCount || 0,
                totalTokens: usage.totalTokenCount || 0,
            },
        };
    },

    async embed(text) {
        const ai = getClient();
        if (!ai) return null;
        const res = await ai.models.embedContent({
            model: env.geminiEmbeddingModel,
            contents: String(text || "").slice(0, 2000),
        });
        const values = res?.embeddings?.[0]?.values || res?.embedding?.values;
        return Array.isArray(values) ? values : null;
    },
};
