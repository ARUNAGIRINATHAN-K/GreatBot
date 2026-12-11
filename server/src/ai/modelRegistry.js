import { env } from "../config/env.js";
import { repos } from "../db/repositories.js";

export const TEXT_MODEL_REGISTRY = [
    {
        providerId: "gemini",
        providerName: "Google Gemini",
        modelId: "gemini-4-hydrogen",
        displayName: "Gemini 4 Hydrogen",
        modality: "text",
        contextLimit: 1_000_000,
        capabilities: {
            chat: true,
            reasoning: true,
            planning: true,
            structuredOutput: true,
            toolCalling: true,
            summarization: true,
            imageGeneration: false,
        },
        recommendedFor: "Default fast reasoning, tool use, and structured agent workflows",
        envVar: "GEMINI_API_KEY",
        isDefaultForProvider: true,
    },
    {
        providerId: "gemini",
        providerName: "Google Gemini",
        modelId: "gemini-3.5-flash-lite",
        displayName: "Gemini 3.5 Flash Lite",
        modality: "text",
        contextLimit: 1_000_000,
        capabilities: {
            chat: true,
            reasoning: false,
            planning: true,
            structuredOutput: true,
            toolCalling: true,
            summarization: true,
            imageGeneration: false,
        },
        recommendedFor: "Low-latency summarization and high-throughput subtasks",
        envVar: "GEMINI_API_KEY",
        isDefaultForProvider: false,
    },
    {
        providerId: "groq",
        providerName: "Groq",
        modelId: "llama-3.3-70b-versatile",
        displayName: "Llama 3.3 70B Versatile",
        modality: "text",
        contextLimit: 128_000,
        capabilities: {
            chat: true,
            reasoning: true,
            planning: true,
            structuredOutput: true,
            toolCalling: true,
            summarization: true,
            imageGeneration: false,
        },
        recommendedFor: "Ultra-fast open-weights tool execution and chat",
        envVar: "GROQ_API_KEY",
        isDefaultForProvider: true,
    },
    {
        providerId: "groq",
        providerName: "Groq",
        modelId: "llama-3.1-8b-instant",
        displayName: "Llama 3.1 8B Instant",
        modality: "text",
        contextLimit: 128_000,
        capabilities: {
            chat: true,
            reasoning: false,
            planning: false,
            structuredOutput: true,
            toolCalling: true,
            summarization: true,
            imageGeneration: false,
        },
        recommendedFor: "Instant classification, routing, and lightweight summaries",
        envVar: "GROQ_API_KEY",
        isDefaultForProvider: false,
    },
    {
        providerId: "openai",
        providerName: "OpenAI",
        modelId: "gpt-4o-mini",
        displayName: "GPT-4o Mini",
        modality: "text",
        contextLimit: 128_000,
        capabilities: {
            chat: true,
            reasoning: true,
            planning: true,
            structuredOutput: true,
            toolCalling: true,
            summarization: true,
            imageGeneration: false,
        },
        recommendedFor: "Cost-effective multi-step planning and tool orchestration",
        envVar: "OPENAI_API_KEY",
        isDefaultForProvider: true,
    },
    {
        providerId: "openai",
        providerName: "OpenAI",
        modelId: "gpt-4o",
        displayName: "GPT-4o",
        modality: "text",
        contextLimit: 128_000,
        capabilities: {
            chat: true,
            reasoning: true,
            planning: true,
            structuredOutput: true,
            toolCalling: true,
            summarization: true,
            imageGeneration: false,
        },
        recommendedFor: "Complex research synthesis and high-precision report writing",
        envVar: "OPENAI_API_KEY",
        isDefaultForProvider: false,
    },
    {
        providerId: "anthropic",
        providerName: "Anthropic",
        modelId: "claude-3-5-sonnet-latest",
        displayName: "Claude 3.5 Sonnet",
        modality: "text",
        contextLimit: 200_000,
        capabilities: {
            chat: true,
            reasoning: true,
            planning: true,
            structuredOutput: true,
            toolCalling: true,
            summarization: true,
            imageGeneration: false,
        },
        recommendedFor: "Deep long-context analysis, technical writing, and code tasks",
        envVar: "ANTHROPIC_API_KEY",
        isDefaultForProvider: true,
    },
];

export const IMAGE_MODEL_REGISTRY = [
    {
        providerId: "openai_images",
        providerName: "OpenAI Images",
        modelId: "gpt-image-1",
        displayName: "GPT Image 1",
        modality: "image",
        contextLimit: 32_000,
        capabilities: {
            chat: false,
            reasoning: false,
            planning: false,
            structuredOutput: false,
            toolCalling: false,
            summarization: false,
            imageGeneration: true,
            imageEdit: true,
        },
        supportedSizes: ["1024x1024", "1536x1024", "1024x1536"],
        recommendedFor: "High-fidelity illustrations, marketing visuals, and diagrams",
        envVar: "OPENAI_API_KEY",
        isDefaultForProvider: true,
    },
    {
        providerId: "openai_images",
        providerName: "OpenAI Images",
        modelId: "dall-e-3",
        displayName: "DALL-E 3",
        modality: "image",
        contextLimit: 4_000,
        capabilities: {
            chat: false,
            reasoning: false,
            planning: false,
            structuredOutput: false,
            toolCalling: false,
            summarization: false,
            imageGeneration: true,
            imageEdit: false,
        },
        supportedSizes: ["1024x1024", "1792x1024", "1024x1792"],
        recommendedFor: "Creative editorial artwork and hero banners",
        envVar: "OPENAI_API_KEY",
        isDefaultForProvider: false,
    },
    {
        providerId: "gemini_images",
        providerName: "Google Gemini Images",
        modelId: "gemini-3.1-flash-lite-image",
        displayName: "Gemini 3.1 Flash Lite Image",
        modality: "image",
        contextLimit: 32_000,
        capabilities: {
            chat: false,
            reasoning: false,
            planning: false,
            structuredOutput: false,
            toolCalling: false,
            summarization: false,
            imageGeneration: true,
            imageEdit: true,
        },
        supportedSizes: ["1024x1024", "1280x720", "720x1280"],
        recommendedFor: "Fast multimodal image generation and visual assets",
        envVar: "GEMINI_API_KEY",
        isDefaultForProvider: true,
    },
    {
        providerId: "stability",
        providerName: "Stability AI",
        modelId: "stable-image-core",
        displayName: "Stable Image Core",
        modality: "image",
        contextLimit: 10_000,
        capabilities: {
            chat: false,
            reasoning: false,
            planning: false,
            structuredOutput: false,
            toolCalling: false,
            summarization: false,
            imageGeneration: true,
            imageEdit: false,
        },
        supportedSizes: ["1024x1024", "1344x768", "768x1344"],
        recommendedFor: "Photorealistic renders and stylized concept imagery",
        envVar: "STABILITY_API_KEY",
        isDefaultForProvider: true,
    },
];

export function isProviderConfigured(providerId) {
    switch (providerId) {
        case "gemini":
        case "gemini_images":
            return Boolean(env.geminiApiKey);
        case "groq":
            return Boolean(env.groqApiKey);
        case "openai":
        case "openai_images":
            return Boolean(env.openaiApiKey);
        case "anthropic":
            return Boolean(env.anthropicApiKey);
        case "stability":
            return Boolean(env.stabilityApiKey);
        default:
            return false;
    }
}

export function getFullModelRegistry() {
    const textModels = TEXT_MODEL_REGISTRY.map((m) => ({
        ...m,
        configured: isProviderConfigured(m.providerId),
    }));
    const imageModels = IMAGE_MODEL_REGISTRY.map((m) => ({
        ...m,
        configured: isProviderConfigured(m.providerId),
    }));

    const textProviders = ["gemini", "groq", "openai", "anthropic"].map((id) => {
        const models = textModels.filter((m) => m.providerId === id);
        return {
            id,
            name: models[0]?.providerName || id,
            modality: "text",
            configured: isProviderConfigured(id),
            envVar: models[0]?.envVar || "",
            defaultModel: models.find((m) => m.isDefaultForProvider)?.modelId || models[0]?.modelId || "",
            models,
        };
    });

    const imageProviders = ["openai_images", "gemini_images", "stability"].map((id) => {
        const models = imageModels.filter((m) => m.providerId === id);
        return {
            id,
            name: models[0]?.providerName || id,
            modality: "image",
            configured: isProviderConfigured(id),
            envVar: models[0]?.envVar || "",
            defaultModel: models.find((m) => m.isDefaultForProvider)?.modelId || models[0]?.modelId || "",
            models,
        };
    });

    return {
        textProviders,
        imageProviders,
        textModels,
        imageModels,
    };
}

export function isTextOnlyModel(modelId) {
    return TEXT_MODEL_REGISTRY.some((m) => m.modelId === modelId);
}

export function isImageModel(modelId) {
    return IMAGE_MODEL_REGISTRY.some((m) => m.modelId === modelId);
}

export async function recordModelUsage({
    userId,
    providerId,
    modelId,
    modality = "text",
    tokenUsage = null,
    imagesGenerated = 0,
    error = "",
}) {
    if (!userId || !providerId || !modelId) return;
    try {
        const filter = {
            userId: String(userId),
            providerId: String(providerId),
            modelId: String(modelId),
        };
        const existing = await repos.modelProviders.findOne(filter);
        const now = new Date().toISOString();
        if (!existing) {
            await repos.modelProviders.create({
                ...filter,
                modality,
                requestCount: 1,
                errorCount: error ? 1 : 0,
                inputTokens: Number(tokenUsage?.inputTokens || 0),
                outputTokens: Number(tokenUsage?.outputTokens || 0),
                totalTokens: Number(tokenUsage?.totalTokens || 0),
                imagesGenerated: Number(imagesGenerated || 0),
                lastUsedAt: now,
                lastError: error ? String(error).slice(0, 400) : "",
            });
        } else {
            await repos.modelProviders.updateOne(filter, {
                $inc: {
                    requestCount: 1,
                    errorCount: error ? 1 : 0,
                    inputTokens: Number(tokenUsage?.inputTokens || 0),
                    outputTokens: Number(tokenUsage?.outputTokens || 0),
                    totalTokens: Number(tokenUsage?.totalTokens || 0),
                    imagesGenerated: Number(imagesGenerated || 0),
                },
                $set: {
                    modality,
                    lastUsedAt: now,
                    ...(error ? { lastError: String(error).slice(0, 400) } : {}),
                },
            });
        }
    } catch {
        // Usage telemetry must never break execution
    }
}
