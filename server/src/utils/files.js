import path from "node:path";
import mime from "mime-types";

const MIME_OVERRIDES = {
    ts: "application/typescript; charset=utf-8",
    tsx: "text/typescript-jsx; charset=utf-8",
    js: "application/javascript; charset=utf-8",
    jsx: "text/javascript; charset=utf-8",
    sql: "application/sql; charset=utf-8",
    md: "text/markdown; charset=utf-8",
    log: "text/plain; charset=utf-8",
    csv: "text/csv; charset=utf-8",
    json: "application/json; charset=utf-8",
    html: "text/html; charset=utf-8",
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
};

export function getMimeType(filenameOrExt) {
    const raw = String(filenameOrExt || "").toLowerCase();
    const ext = path.extname(raw).replace(/^\.+/, "") || raw.replace(/^\.+/, "");
    return MIME_OVERRIDES[ext] || mime.lookup(raw) || "text/plain; charset=utf-8";
}

export function sanitizeFilenameWithExtension(name, fallbackExt = "txt") {
    const cleanFallback = String(fallbackExt || "txt")
        .replace(/[^a-zA-Z0-9]/g, "")
        .toLowerCase() || "txt";
    const raw = String(name || `file-${Date.now()}.${cleanFallback}`).trim();
    const rawExt = path.extname(raw).replace(/^\.+/, "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
    const ext = rawExt || cleanFallback;
    const base = path
        .basename(raw, path.extname(raw))
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .replace(/^\.+/, "")
        .slice(0, 100);

    const safeName = `${base || "file"}.${ext}`;
    return { safeName, format: ext };
}

export function buildContentDisposition(downloadName, inline = false) {
    const asciiSafe = String(downloadName || "file").replace(/["\\\r\n]/g, "_");
    const encodedName = encodeURIComponent(asciiSafe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return `${inline ? "inline" : "attachment"}; filename="${asciiSafe}"; filename*=UTF-8''${encodedName}`;
}

export function resolveConfinedPath(baseDir, ...segments) {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, ...segments);
    if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
        throw new Error("Path traversal blocked: target outside allowed directory");
    }
    return resolvedTarget;
}

export function formatReportContent(filename, format, content) {
    const rawFormat = String(format || "")
        .trim()
        .replace(/^\.+/, "")
        .toLowerCase();
    let textContent = String(content ?? "");
    if (rawFormat === "json" || String(filename).endsWith(".json")) {
        try {
            textContent = JSON.stringify(JSON.parse(textContent), null, 2);
        } catch {
            // Keep raw text when not valid JSON
        }
    }
    return { rawFormat, textContent };
}

export function truncateText(text, maxLen, suffix = "characters") {
    const str = String(text || "");
    if (str.length <= maxLen) return str;
    return `${str.slice(0, maxLen)}\n... [truncated ${str.length - maxLen} ${suffix}]`;
}
