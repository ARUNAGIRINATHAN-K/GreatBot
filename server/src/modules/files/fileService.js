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
} from "../../utils/files.js";

export async function saveGeneratedFile({
    userId,
    taskId = null,
    agentId = null,
    conversationId = null,
    filename,
    format = "txt",
    content,
}) {
    const { rawFormat, textContent } = formatReportContent(filename, format, content);
    const { safeName, format: ext } = sanitizeFilenameWithExtension(filename, rawFormat || "txt");
    const fileId = createObjectId();
    const userDir = resolveConfinedPath(env.filesDir, String(userId));
    await fs.mkdir(userDir, { recursive: true });

    const diskName = `${fileId}_${safeName}`;
    const fullPath = resolveConfinedPath(userDir, diskName);
    const buffer = Buffer.from(textContent, "utf8");
    await fs.writeFile(fullPath, buffer);

    const relPath = path.join(String(userId), diskName);
    const record = await repos.generatedFiles.create({
        _id: fileId,
        userId: String(userId),
        taskId: taskId ? String(taskId) : null,
        agentId: agentId ? String(agentId) : null,
        conversationId: conversationId ? String(conversationId) : null,
        originalName: safeName,
        storageRelPath: relPath,
        format: ext,
        mimeType: getMimeType(safeName),
        size: buffer.byteLength,
    });

    return record;
}

export async function readUserFileContent(userId, fileId) {
    const record = await repos.generatedFiles.findOne({ _id: String(fileId), userId: String(userId) });
    if (!record) return null;
    const fullPath = resolveConfinedPath(env.filesDir, record.storageRelPath);
    const content = await fs.readFile(fullPath, "utf8");
    return { record, content };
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
