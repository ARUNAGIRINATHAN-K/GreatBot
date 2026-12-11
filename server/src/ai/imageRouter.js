import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env.js";
import { getFullModelRegistry, isTextOnlyModel, recordModelUsage } from "./modelRegistry.js";

let customTestImageProvider = null;

export function setTestImageProvider(provider) {
    customTestImageProvider = provider;
}

function getGeminiImageClient() {
    if (!env.geminiApiKey) return null;
    return new GoogleGenAI({
        apiKey: env.geminiApiKey,
        httpOptions: {
            headers: {
                "User-Agent": "aistudio-build",
            },
        },
    });
}

async function generateWithOpenAI({ prompt, model, size = "1024x1024" }) {
    if (!env.openaiApiKey) {
        throw new Error("OPENAI_API_KEY is not configured on the server for OpenAI image generation.");
    }
    const targetModel = model || env.openaiImageModel || "gpt-image-1";
    const body = {
        model: targetModel,
        prompt,
        size,
        n: 1,
    };
    if (targetModel !== "gpt-image-1") {
        body.response_format = "b64_json";
    }

    const res = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${env.openaiApiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`OpenAI Images API error (${res.status}): ${text.slice(0, 240)}`);
    }

    const data = await res.json();
    const first = data?.data?.[0];
    let buffer;
    if (first?.b64_json) {
        buffer = Buffer.from(first.b64_json, "base64");
    } else if (first?.url) {
        const imgRes = await fetch(first.url, { signal: AbortSignal.timeout(20_000) });
        if (!imgRes.ok) throw new Error(`Failed to fetch generated image (${imgRes.status})`);
        buffer = Buffer.from(await imgRes.arrayBuffer());
    } else {
        throw new Error("OpenAI Images API did not return image data.");
    }

    return {
        buffer,
        mimeType: "image/png",
        format: "png",
        providerId: "openai_images",
        modelId: targetModel,
        revisedPrompt: first?.revised_prompt || prompt,
    };
}

async function generateWithGeminiImages({ prompt, model }) {
    const ai = getGeminiImageClient();
    if (!ai) {
        throw new Error("GEMINI_API_KEY is not configured on the server for Gemini image generation.");
    }
    const targetModel = model || env.geminiImageModel || "gemini-3.1-flash-lite-image";
    const response = await ai.models.generateContent({
        model: targetModel,
        contents: prompt,
        config: {
            responseModalities: ["IMAGE"],
        },
    });

    const parts = response?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find((p) => p.inlineData?.data);
    if (!imgPart?.inlineData?.data) {
        throw new Error("Gemini image model did not return image data. Verify your billing-enabled GEMINI_API_KEY in server settings.");
    }

    const mimeType = imgPart.inlineData.mimeType || "image/png";
    const format = mimeType.includes("jpeg") ? "jpg" : mimeType.includes("webp") ? "webp" : "png";
    return {
        buffer: Buffer.from(imgPart.inlineData.data, "base64"),
        mimeType,
        format,
        providerId: "gemini_images",
        modelId: targetModel,
        revisedPrompt: prompt,
    };
}

async function generateWithStability({ prompt, model, aspectRatio = "1:1" }) {
    if (!env.stabilityApiKey) {
        throw new Error("STABILITY_API_KEY is not configured on the server for Stability image generation.");
    }
    const targetModel = model || env.stabilityImageModel || "stable-image-core";
    const form = new FormData();
    form.append("prompt", prompt);
    form.append("output_format", "png");
    form.append("aspect_ratio", aspectRatio);

    const res = await fetch("https://api.stability.ai/v2beta/stable-image/generate/core", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${env.stabilityApiKey}`,
            Accept: "image/*",
        },
        body: form,
        signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Stability AI error (${res.status}): ${errText.slice(0, 240)}`);
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    return {
        buffer,
        mimeType: "image/png",
        format: "png",
        providerId: "stability",
        modelId: targetModel,
        revisedPrompt: prompt,
    };
}

const IMAGE_ADAPTERS = {
    openai_images: {
        isConfigured: () => Boolean(env.openaiApiKey),
        generate: generateWithOpenAI,
    },
    gemini_images: {
        isConfigured: () => Boolean(env.geminiApiKey),
        generate: generateWithGeminiImages,
    },
    stability: {
        isConfigured: () => Boolean(env.stabilityApiKey),
        generate: generateWithStability,
    },
};

const IMAGE_PRIORITY = ["openai_images", "gemini_images", "stability"];

export function getImageProviderCatalog() {
    return getFullModelRegistry().imageProviders;
}

export async function generateImageAsset({
    userId,
    prompt,
    provider = "auto",
    model = "",
    size = "1024x1024",
    aspectRatio = "1:1",
}) {
    if (!prompt || !String(prompt).trim()) {
        throw new Error("Image prompt is required.");
    }

    // Strict separation: never route image generation to text-only models
    if (model && isTextOnlyModel(model)) {
        throw new Error(
            `Model "${model}" is a text-only model and cannot generate images. Select a dedicated image generation model (e.g., gpt-image-1, dall-e-3, gemini-3.1-flash-lite-image, or stable-image-core).`
        );
    }

    if (customTestImageProvider) {
        const result = await customTestImageProvider.generate({ prompt, provider, model, size, aspectRatio });
        if (userId) {
            await recordModelUsage({
                userId,
                providerId: result.providerId || "test_images",
                modelId: result.modelId || model || "test-image-model",
                modality: "image",
                imagesGenerated: 1,
            });
        }
        return result;
    }

    let selectedId = null;
    if (provider && provider !== "auto" && IMAGE_ADAPTERS[provider]) {
        if (!IMAGE_ADAPTERS[provider].isConfigured()) {
            throw new Error(
                `Image provider "${provider}" is not configured on the server. Set its API key in the server environment.`
            );
        }
        selectedId = provider;
    } else {
        selectedId = IMAGE_PRIORITY.find((id) => IMAGE_ADAPTERS[id].isConfigured()) || null;
    }

    if (!selectedId) {
        throw new Error(
            "No dedicated image generation provider is configured on the server. Set OPENAI_API_KEY, GEMINI_API_KEY, or STABILITY_API_KEY in the server environment."
        );
    }

    try {
        const result = await IMAGE_ADAPTERS[selectedId].generate({ prompt, model, size, aspectRatio });
        if (userId) {
            await recordModelUsage({
                userId,
                providerId: result.providerId,
                modelId: result.modelId,
                modality: "image",
                imagesGenerated: 1,
            });
        }
        return result;
    } catch (err) {
        if (userId) {
            await recordModelUsage({
                userId,
                providerId: selectedId,
                modelId: model || selectedId,
                modality: "image",
                error: err.message,
            });
        }
        throw err;
    }
}
