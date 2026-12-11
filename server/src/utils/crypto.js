import crypto from "node:crypto";
import { env } from "../config/env.js";

function deriveKey(rawSecret) {
    return crypto.createHash("sha256").update(String(rawSecret || env.encryptionKey)).digest();
}

export function encryptSecret(plaintext, secret = env.encryptionKey) {
    if (plaintext === null || plaintext === undefined || plaintext === "") return "";
    const iv = crypto.randomBytes(12);
    const key = deriveKey(secret);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(payload, secret = env.encryptionKey) {
    if (!payload) return "";
    const parts = String(payload).split(":");
    if (parts.length !== 3) {
        throw new Error("Invalid encrypted secret format");
    }
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, "base64");
    const authTag = Buffer.from(tagB64, "base64");
    const encrypted = Buffer.from(dataB64, "base64");
    const key = deriveKey(secret);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString("utf8");
}

export function createObjectId() {
    return crypto.randomBytes(12).toString("hex");
}

export function computeHmacSignature(payload, secret = env.webhookSecret) {
    const body = typeof payload === "string" ? payload : JSON.stringify(payload || {});
    return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

export function verifyHmacSignature(payload, providedSignature, secret = env.webhookSecret) {
    if (!providedSignature || typeof providedSignature !== "string") return false;
    const expected = computeHmacSignature(payload, secret);
    const cleanProvided = providedSignature.replace(/^sha256=/i, "").trim();
    const expectedBuf = Buffer.from(expected, "utf8");
    const providedBuf = Buffer.from(cleanProvided, "utf8");
    if (expectedBuf.length !== providedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function sha256(value) {
    return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}
