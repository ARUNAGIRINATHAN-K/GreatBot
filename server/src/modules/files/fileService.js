import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../../config/env.js";
import { repos } from "../../db/repositories.js";
import { createObjectId } from "../../utils/crypto.js";
import {
    buildContentDisposition,
    formatReportContent,
    getMimeType,
    resolveConfinedPath,
    sanitizeFilenameWithExtension,
    truncateText,
} from "../../utils/files.js";
import { generateImageAsset } from "../../ai/imageRouter.js";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_TEXT_EXTENSIONS = new Set([
    "txt", "md", "csv", "json", "html", "xml", "yaml", "yml", "log", "js", "ts", "jsx", "tsx", "py", "sql",
]);

const ALLOWED_BINARY_SIGNATURES = {
    png: {
        mime: "image/png",
        category: "image",
        match: (buf) => buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47,
    },
    jpg: {
        mime: "image/jpeg",
        category: "image",
        match: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
    },
    jpeg: {
        mime: "image/jpeg",
        category: "image",
        match: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
    },
    webp: {
        mime: "image/webp",
        category: "image",
        match: (buf) =>
            buf.length >= 12 &&
            buf.subarray(0, 4).toString("ascii") === "RIFF" &&
            buf.subarray(8, 12).toString("ascii") === "WEBP",
    },
    gif: {
        mime: "image/gif",
        category: "image",
        match: (buf) => buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF89a" || buf.subarray(0, 6).toString("ascii") === "GIF87a"),
    },
    pdf: {
        mime: "application/pdf",
        category: "document",
        match: (buf) => buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "%PDF",
    },
    docx: {
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        category: "document",
        match: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04,
    },
};

function isLikelyPlainText(buffer) {
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    for (let i = 0; i < sample.length; i++) {
        // Reject NUL bytes in text files
        if (sample[i] === 0x00) return false;
    }
    return true;
}

export async function saveBinaryFile({
    userId,
    taskId = null,
    agentId = null,
    conversationId = null,
    reportId = null,
    filename,
    format,
    mimeType,
    buffer,
    category = "document",
    folder = "general",
    tags = [],
    sourceType = "generated",
    provider = "",
    model = "",
    prompt = "",
}) {
    const { safeName, format: ext } = sanitizeFilenameWithExtension(filename, format || "bin");
    const fileId = createObjectId();
    const userDir = resolveConfinedPath(env.filesDir, String(userId));
    await fs.mkdir(userDir, { recursive: true });

    const diskName = `${fileId}_${safeName}`;
    const fullPath = resolveConfinedPath(userDir, diskName);
    await fs.writeFile(fullPath, buffer);

    const relPath = path.join(String(userId), diskName);
    const record = await repos.generatedFiles.create({
        _id: fileId,
        userId: String(userId),
        taskId: taskId ? String(taskId) : null,
        agentId: agentId ? String(agentId) : null,
        conversationId: conversationId ? String(conversationId) : null,
        reportId: reportId ? String(reportId) : null,
        originalName: safeName,
        storageRelPath: relPath,
        format: ext,
        mimeType: mimeType || getMimeType(safeName),
        size: buffer.byteLength,
        category,
        folder: String(folder || "general").trim().slice(0, 80) || "general",
        tags: Array.isArray(tags) ? tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 12) : [],
        sourceType,
        provider: String(provider || ""),
        model: String(model || ""),
        prompt: String(prompt || "").slice(0, 2000),
    });

    return record;
}

export async function saveGeneratedFile({
    userId,
    taskId = null,
    agentId = null,
    conversationId = null,
    reportId = null,
    filename,
    format = "txt",
    content,
    category = "document",
    folder = "general",
    tags = [],
    sourceType = "generated",
}) {
    const { rawFormat, textContent } = formatReportContent(filename, format, content);
    const buffer = Buffer.from(textContent, "utf8");
    return saveBinaryFile({
        userId,
        taskId,
        agentId,
        conversationId,
        reportId,
        filename,
        format: rawFormat || "txt",
        mimeType: getMimeType(rawFormat || filename),
        buffer,
        category,
        folder,
        tags,
        sourceType,
    });
}

export async function validateAndSaveUploadedFile({
    userId,
    originalName,
    buffer,
    folder = "uploads",
    tags = [],
}) {
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
        throw new Error("Uploaded file is empty.");
    }
    if (buffer.byteLength > MAX_UPLOAD_BYTES) {
        throw new Error(`Uploaded file exceeds maximum allowed size (${MAX_UPLOAD_BYTES / (1024 * 1024)}MB).`);
    }

    const { safeName, format: ext } = sanitizeFilenameWithExtension(originalName || "upload.txt", "txt");

    let verifiedMime = "";
    let category = "upload";

    if (ALLOWED_BINARY_SIGNATURES[ext]) {
        const sig = ALLOWED_BINARY_SIGNATURES[ext];
        if (!sig.match(buffer)) {
            throw new Error(`File contents do not match the declared ".${ext}" format.`);
        }
        verifiedMime = sig.mime;
        category = sig.category === "image" ? "image" : "upload";
    } else if (ALLOWED_TEXT_EXTENSIONS.has(ext)) {
        if (!isLikelyPlainText(buffer)) {
            throw new Error(`File ".${ext}" contains unexpected binary bytes and was rejected.`);
        }
        verifiedMime = getMimeType(safeName);
        category = "upload";
    } else {
        throw new Error(
            `Unsupported file extension ".${ext}". Allowed formats: png, jpg, jpeg, webp, gif, pdf, docx, txt, md, csv, json, html, xml, yaml, sql, js, ts, py.`
        );
    }

    return saveBinaryFile({
        userId,
        filename: safeName,
        format: ext,
        mimeType: verifiedMime,
        buffer,
        category,
        folder: folder || "uploads",
        tags,
        sourceType: "uploaded",
    });
}

export async function generateAndSaveImage({
    userId,
    agentId = null,
    taskId = null,
    conversationId = null,
    prompt,
    filename = "",
    provider = "auto",
    model = "",
    size = "1024x1024",
    aspectRatio = "1:1",
    folder = "images",
    tags = [],
}) {
    const generated = await generateImageAsset({
        userId,
        prompt,
        provider,
        model,
        size,
        aspectRatio,
    });

    const slug = String(prompt || "generated_image")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 48);
    const desiredName = filename || `${slug || "image"}_${Date.now()}.${generated.format || "png"}`;

    return saveBinaryFile({
        userId,
        agentId,
        taskId,
        conversationId,
        filename: desiredName,
        format: generated.format || "png",
        mimeType: generated.mimeType || "image/png",
        buffer: generated.buffer,
        category: "image",
        folder: folder || "images",
        tags: tags.length ? tags : ["ai-image", generated.providerId],
        sourceType: "image_generation",
        provider: generated.providerId,
        model: generated.modelId,
        prompt: generated.revisedPrompt || prompt,
    });
}

export async function readUserFileContent(userId, fileId) {
    const record = await repos.generatedFiles.findOne({ _id: String(fileId), userId: String(userId) });
    if (!record) return null;
    const fullPath = resolveConfinedPath(env.filesDir, record.storageRelPath);
    const ext = String(record.format || "").toLowerCase();
    if (ALLOWED_TEXT_EXTENSIONS.has(ext) || record.mimeType?.startsWith("text/") || record.mimeType?.includes("json")) {
        const content = await fs.readFile(fullPath, "utf8");
        return { record, content, isBinary: false };
    }
    const buffer = await fs.readFile(fullPath);
    return {
        record,
        content: `[Binary ${ext.toUpperCase()} file: ${record.originalName}, ${buffer.byteLength} bytes]`,
        buffer,
        isBinary: true,
    };
}

export async function getUserFilePreview(userId, fileId) {
    const record = await repos.generatedFiles.findOne({ _id: String(fileId), userId: String(userId) });
    if (!record) return null;
    const fullPath = resolveConfinedPath(env.filesDir, record.storageRelPath);
    const ext = String(record.format || "").toLowerCase();

    if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) {
        const buffer = await fs.readFile(fullPath);
        return {
            record,
            previewType: "image",
            dataUrl: `data:${record.mimeType || getMimeType(ext)};base64,${buffer.toString("base64")}`,
        };
    }

    if (ALLOWED_TEXT_EXTENSIONS.has(ext)) {
        const text = await fs.readFile(fullPath, "utf8");
        return {
            record,
            previewType: ext === "md" ? "markdown" : ext === "json" ? "json" : ext === "csv" ? "csv" : "text",
            text: truncateText(text, 60_000),
        };
    }

    if (record.reportId) {
        const report = await repos.reports.findOne({ _id: String(record.reportId), userId: String(userId) });
        if (report?.markdownPreview) {
            return {
                record,
                previewType: "markdown",
                text: report.markdownPreview,
                note: `Showing structured preview of ${ext.toUpperCase()} report. Download for the full formatted file.`,
            };
        }
    }

    return {
        record,
        previewType: "binary",
        text: `Binary ${ext.toUpperCase()} document (${record.size} bytes). Use Download to open locally.`,
    };
}

export async function updateUserFile(userId, fileId, updates = {}) {
    const record = await repos.generatedFiles.findOne({ _id: String(fileId), userId: String(userId) });
    if (!record) return null;

    const patch = {};
    if (updates.originalName && String(updates.originalName).trim()) {
        const { safeName } = sanitizeFilenameWithExtension(updates.originalName, record.format || "txt");
        patch.originalName = safeName;
    }
    if (updates.folder !== undefined) {
        patch.folder = String(updates.folder || "general").trim().slice(0, 80) || "general";
    }
    if (Array.isArray(updates.tags)) {
        patch.tags = updates.tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 12);
    }
    if (updates.category && ["upload", "report", "image", "document", "other"].includes(updates.category)) {
        patch.category = updates.category;
    }

    return repos.generatedFiles.updateOne({ _id: String(fileId), userId: String(userId) }, { $set: patch });
}

export async function getUserFileForDownload(userId, fileId) {
    const record = await repos.generatedFiles.findOne({ _id: String(fileId), userId: String(userId) });
    if (!record) return null;
    const fullPath = resolveConfinedPath(env.filesDir, record.storageRelPath);
    const buffer = await fs.readFile(fullPath);
    return {
        record,
        buffer,
        contentType: record.mimeType || getMimeType(record.originalName),
        disposition: buildContentDisposition(record.originalName, false),
    };
}

export async function deleteUserFile(userId, fileId) {
    const record = await repos.generatedFiles.findOne({ _id: String(fileId), userId: String(userId) });
    if (!record) return false;
    try {
        const fullPath = resolveConfinedPath(env.filesDir, record.storageRelPath);
        await fs.unlink(fullPath);
    } catch {
        // File already missing on disk
    }
    await repos.generatedFiles.deleteOne({ _id: String(fileId), userId: String(userId) });
    return true;
}
