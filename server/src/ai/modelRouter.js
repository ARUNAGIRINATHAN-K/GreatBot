import { geminiProvider } from "./providers/geminiProvider.js";
import { groqProvider, openaiProvider } from "./providers/openaiCompat.js";
import { anthropicProvider } from "./providers/anthropic.js";
import { getFullModelRegistry, recordModelUsage } from "./modelRegistry.js";

const PROVIDERS = {
    gemini: geminiProvider,
    groq: groqProvider,
    openai: openaiProvider,
    anthropic: anthropicProvider,
};

const PRIORITY = ["gemini", "groq", "openai", "anthropic"];

let customTestProvider = null;

export function setTestAIProvider(provider) {
    customTestProvider = provider;
}

export function getProviderCatalog() {
    const { textProviders } = getFullModelRegistry();
    return textProviders.map((p) => ({
        id: p.id,
        name: p.name,
        configured: p.configured,
        defaultModel: p.defaultModel,
        models: p.models,
    }));
}

export function resolveProvider(requestedProvider = "auto") {
    if (customTestProvider) return { id: customTestProvider.name || "test", adapter: customTestProvider };

    if (requestedProvider && requestedProvider !== "auto" && PROVIDERS[requestedProvider]) {
        if (PROVIDERS[requestedProvider].isConfigured()) {
            return { id: requestedProvider, adapter: PROVIDERS[requestedProvider] };
        }
    }

    for (const key of PRIORITY) {
        if (PROVIDERS[key].isConfigured()) {
            return { id: key, adapter: PROVIDERS[key] };
        }
    }

    return null;
}

function getFallbackChain(requestedProvider = "auto") {
    if (customTestProvider) {
        return [{ id: customTestProvider.name || "test", adapter: customTestProvider }];
    }
    const order = [];
    if (requestedProvider && requestedProvider !== "auto" && PROVIDERS[requestedProvider]?.isConfigured()) {
        order.push({ id: requestedProvider, adapter: PROVIDERS[requestedProvider] });
    }
    for (const key of PRIORITY) {
        if (!order.some((o) => o.id === key) && PROVIDERS[key].isConfigured()) {
            order.push({ id: key, adapter: PROVIDERS[key] });
        }
    }
    return order;
}

export async function generateCompletion(params) {
    const chain = getFallbackChain(params.provider);
    if (chain.length === 0) {
        throw new Error(
            "No AI text provider API key is configured on the server. Set GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in the server environment."
        );
    }

    let lastErr;
    for (const entry of chain) {
        const providerId = entry.id;
        const modelUsed = params.model || "auto";
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const result = await entry.adapter.generate(params);
                const resolvedModelId = result.model || modelUsed;
                if (params.userId) {
                    await recordModelUsage({
                        userId: params.userId,
                        providerId,
                        modelId: resolvedModelId,
                        modality: "text",
                        tokenUsage: result.tokenUsage,
                    });
                }
                return { ...result, providerId, modelId: resolvedModelId };
            } catch (err) {
                lastErr = err;
                const statusHint = String(err.message || "");
                const isRetryable = statusHint.includes("429") || statusHint.includes("503") || statusHint.includes("timeout");
                if (!isRetryable || attempt === 1) {
                    if (params.userId) {
                        await recordModelUsage({
                            userId: params.userId,
                            providerId,
                            modelId: modelUsed,
                            modality: "text",
                            error: err.message,
                        });
                    }
                    break;
                }
                await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
            }
        }
        // Only fall back across providers if user chose "auto"
        if (params.provider && params.provider !== "auto") break;
    }

    throw lastErr;
}

export async function generateEmbedding(text) {
    if (customTestProvider?.embed) {
        return customTestProvider.embed(text);
    }
    if (geminiProvider.isConfigured()) {
        try {
            return await geminiProvider.embed(text);
        } catch {
            return null;
        }
    }
    return null;
}
