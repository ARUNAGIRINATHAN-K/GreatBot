import { geminiProvider } from "./providers/geminiProvider.js";
import { groqProvider, openaiProvider } from "./providers/openaiCompat.js";
import { anthropicProvider } from "./providers/anthropic.js";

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

const PROVIDER_NAMES = {
    gemini: "Google Gemini",
    groq: "Groq",
    openai: "OpenAI",
    anthropic: "Anthropic",
};

export function getProviderCatalog() {
    return PRIORITY.map((key) => ({
        id: key,
        name: PROVIDER_NAMES[key] || key,
        configured: PROVIDERS[key].isConfigured(),
        defaultModel:
            key === "gemini"
                ? "gemini-4-hydrogen"
                : key === "groq"
                ? "llama-3.3-70b-versatile"
                : key === "openai"
                ? "gpt-4o-mini"
                : "claude-3-5-sonnet-latest",
    }));
}

export function resolveProvider(requestedProvider = "auto") {
    if (customTestProvider) return customTestProvider;

    if (requestedProvider && requestedProvider !== "auto" && PROVIDERS[requestedProvider]) {
        if (PROVIDERS[requestedProvider].isConfigured()) {
            return PROVIDERS[requestedProvider];
        }
    }

    for (const key of PRIORITY) {
        if (PROVIDERS[key].isConfigured()) {
            return PROVIDERS[key];
        }
    }

    return null;
}

export async function generateCompletion(params) {
    const provider = resolveProvider(params.provider);
    if (!provider) {
        throw new Error(
            "No AI provider API key is configured on the server. Set GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in the server environment."
        );
    }

    let lastErr;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            return await provider.generate(params);
        } catch (err) {
            lastErr = err;
            const statusHint = String(err.message || "");
            const isRetryable = statusHint.includes("429") || statusHint.includes("503") || statusHint.includes("timeout");
            if (!isRetryable || attempt === 1) break;
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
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
