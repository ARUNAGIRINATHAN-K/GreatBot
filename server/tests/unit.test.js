import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";

import { STATES, canTransition, assertValidTransition } from "../src/runtime/stateMachine.js";
import { isPrivateIp, validateOutboundUrl } from "../src/tools/ssrfGuard.js";
import { encryptSecret, decryptSecret, computeHmacSignature, verifyHmacSignature } from "../src/utils/crypto.js";
import { sanitizeFilenameWithExtension, resolveConfinedPath, buildContentDisposition, getMimeType } from "../src/utils/files.js";
import { PERMISSION, resolveToolPermission } from "../src/tools/permissions.js";
import { computeNextRunAt } from "../src/modules/scheduler/schedulerService.js";
import { resetLocalStore } from "../src/config/database.js";
import { createOrDeduplicateMemory, retrieveRelevantMemories } from "../src/modules/memory/memoryService.js";

test("State Machine: validates legal and illegal transitions", () => {
    assert.equal(canTransition(STATES.QUEUED, STATES.PLANNING), true);
    assert.equal(canTransition(STATES.RUNNING, STATES.WAITING_APPROVAL), true);
    assert.equal(canTransition(STATES.WAITING_APPROVAL, STATES.QUEUED), true);
    assert.equal(canTransition(STATES.PAUSED, STATES.QUEUED), true);
    assert.equal(canTransition(STATES.COMPLETED, STATES.WAITING_APPROVAL), false);
    assert.throws(() => assertValidTransition(STATES.IDLE, STATES.COMPLETED), /Invalid task state transition/);
});

test("SSRF Guard: blocks private IPs, metadata endpoints, localhost, and non-HTTP schemes", async () => {
    assert.equal(isPrivateIp("127.0.0.1"), true);
    assert.equal(isPrivateIp("10.0.0.5"), true);
    assert.equal(isPrivateIp("172.16.10.1"), true);
    assert.equal(isPrivateIp("192.168.1.25"), true);
    assert.equal(isPrivateIp("169.254.169.254"), true);
    assert.equal(isPrivateIp("::1"), true);
    assert.equal(isPrivateIp("::ffff:127.0.0.1"), true);
    assert.equal(isPrivateIp("8.8.8.8"), false);

    await assert.rejects(() => validateOutboundUrl("http://localhost:3000/api", { skipDnsLookup: true }), /blocked/i);
    await assert.rejects(() => validateOutboundUrl("http://127.0.0.1:8080/admin", { skipDnsLookup: true }), /blocked/i);
    await assert.rejects(() => validateOutboundUrl("http://169.254.169.254/latest/meta-data", { skipDnsLookup: true }), /blocked/i);
    await assert.rejects(() => validateOutboundUrl("http://metadata.google.internal/computeMetadata", { skipDnsLookup: true }), /blocked/i);
    await assert.rejects(() => validateOutboundUrl("file:///etc/passwd", { skipDnsLookup: true }), /not permitted/i);
    await assert.rejects(() => validateOutboundUrl("https://user:pass@example.com/api", { skipDnsLookup: true }), /credentials/i);

    const safe = await validateOutboundUrl("https://api.example.com/v1/items", { skipDnsLookup: true });
    assert.equal(safe, "https://api.example.com/v1/items");
});

test("Crypto: AES-256-GCM encryption roundtrip and HMAC webhook signatures", () => {
    const secret = "test-master-encryption-secret-32bytes";
    const plaintext = "oauth_refresh_token_987654321";
    const encrypted = encryptSecret(plaintext, secret);

    assert.notEqual(encrypted, plaintext);
    assert.equal(encrypted.split(":").length, 3);
    assert.equal(decryptSecret(encrypted, secret), plaintext);
    assert.throws(() => decryptSecret(encrypted, "wrong-secret"));

    const payload = { event: "issue.opened", objective: "Triage bug #42" };
    const sig = computeHmacSignature(payload, "whsec_test");
    assert.equal(verifyHmacSignature(payload, `sha256=${sig}`, "whsec_test"), true);
    assert.equal(verifyHmacSignature(payload, "sha256=deadbeef", "whsec_test"), false);
});

test("Files utility: sanitizes names, blocks path traversal, and resolves MIME types", () => {
    const { safeName, format } = sanitizeFilenameWithExtension("../../etc/passwd.md", "txt");
    assert.equal(safeName, "passwd.md");
    assert.equal(format, "md");

    const base = path.join(os.tmpdir(), "greatbot-confined-test");
    const allowed = resolveConfinedPath(base, "user1", "report.md");
    assert.equal(allowed.startsWith(path.resolve(base)), true);
    assert.throws(() => resolveConfinedPath(base, "..", "escape.txt"), /Path traversal blocked/);

    assert.match(buildContentDisposition("weekly report.md"), /attachment; filename="weekly report\.md"/);
    assert.match(getMimeType("summary.md"), /text\/markdown/);
});

test("Tool Permission Policy: enforces agent capabilities and override precedence", () => {
    const httpMutateTool = { name: "http_mutate", category: "http", defaultPermission: PERMISSION.APPROVAL_REQUIRED };
    const disabledAgent = { name: "Researcher", enabledTools: { apiRequests: false }, permissions: {} };
    const enabledAgent = { name: "OpsBot", enabledTools: { apiRequests: true }, permissions: {} };

    assert.equal(resolveToolPermission({ tool: httpMutateTool, agent: disabledAgent, user: {} }).decision, PERMISSION.DENY);
    assert.equal(resolveToolPermission({ tool: httpMutateTool, agent: enabledAgent, user: {} }).decision, PERMISSION.APPROVAL_REQUIRED);

    const agentAllow = { ...enabledAgent, permissions: { http_mutate: PERMISSION.ALLOW } };
    assert.equal(resolveToolPermission({ tool: httpMutateTool, agent: agentAllow, user: {} }).decision, PERMISSION.ALLOW);

    const userDeny = { preferences: { defaultToolPolicies: { http_mutate: PERMISSION.DENY } } };
    assert.equal(resolveToolPermission({ tool: httpMutateTool, agent: enabledAgent, user: userDeny }).decision, PERMISSION.DENY);
});

test("Scheduler: computes nextRunAt for cron, interval, and once", () => {
    const base = new Date("2026-01-15T08:00:00.000Z");

    const nextCron = computeNextRunAt({ scheduleType: "cron", cronExpression: "0 9 * * *", timezone: "UTC" }, base);
    assert.equal(nextCron, "2026-01-15T09:00:00.000Z");

    const nextInterval = computeNextRunAt({ scheduleType: "interval", intervalMinutes: 30 }, base);
    assert.equal(nextInterval, "2026-01-15T08:30:00.000Z");

    const futureOnce = computeNextRunAt({ scheduleType: "once", runAt: "2026-01-16T10:00:00.000Z" }, base);
    assert.equal(futureOnce, "2026-01-16T10:00:00.000Z");

    assert.throws(() => computeNextRunAt({ scheduleType: "cron", cronExpression: "not a cron" }, base), /Invalid cron/);
});

test("Memory Pipeline: deduplicates semantically identical facts and ranks relevant matches", async () => {
    resetLocalStore(null);
    const userId = "user-mem-1";

    const m1 = await createOrDeduplicateMemory({
        userId,
        category: "semantic",
        content: "User prefers concise Monday morning executive summaries in Markdown.",
        importance: 0.7,
        source: "manual",
    });
    const m2 = await createOrDeduplicateMemory({
        userId,
        category: "semantic",
        content: "user prefers concise monday morning executive summaries in markdown.",
        importance: 0.9,
        source: "chat",
    });

    assert.equal(m1._id, m2._id);
    assert.equal(m2.importance, 0.9);

    await createOrDeduplicateMemory({
        userId,
        category: "procedural",
        content: "Always check staging server health before deploying backend services.",
        importance: 0.8,
        source: "manual",
    });

    const results = await retrieveRelevantMemories({
        userId,
        query: "executive summaries markdown Monday",
        limit: 5,
    });
    assert.ok(results.length >= 1);
    assert.match(results[0].content, /executive summaries/i);
});
