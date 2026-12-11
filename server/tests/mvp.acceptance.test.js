import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import request from "supertest";
import { io as createSocketClient } from "socket.io-client";

import { createApp } from "../src/app.js";
import { initSocketServer } from "../src/sockets/socketServer.js";
import { resetLocalStore } from "../src/config/database.js";
import { repos } from "../src/db/repositories.js";
import { setTestAIProvider } from "../src/ai/modelRouter.js";
import { setTestImageProvider } from "../src/ai/imageRouter.js";
import { detectDependencyCycle } from "../src/runtime/coordinator.js";
import { recoverStaleTasks } from "../src/runtime/checkpointManager.js";
import { STATES } from "../src/runtime/stateMachine.js";

const CSRF = { "X-Requested-With": "GreatBot-Client" };

// Valid minimal 1x1 PNG buffer (with authentic PNG magic header 89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG_BASE64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const VALID_PNG_BUFFER = Buffer.from(VALID_PNG_BASE64, "base64");

async function waitForTaskStatus(app, token, taskId, expectedStatuses, timeoutMs = 6000) {
    const targets = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const res = await request(app)
            .get(`/api/v1/tasks/${taskId}`)
            .set("Authorization", `Bearer ${token}`);
        if (res.status === 200 && targets.includes(res.body.task.status)) {
            return res.body;
        }
        await new Promise((r) => setTimeout(r, 40));
    }
    const finalRes = await request(app).get(`/api/v1/tasks/${taskId}`).set("Authorization", `Bearer ${token}`);
    throw new Error(
        `Timed out waiting for task ${taskId} to reach ${targets.join("|")}; current status=${finalRes.body?.task?.status}, error=${finalRes.body?.task?.error}`
    );
}

async function registerUser(app, { name, email, password = "Password123!" }) {
    const res = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name, email, password });
    assert.equal(res.status, 201, `Failed registering ${email}: ${JSON.stringify(res.body)}`);
    return {
        token: res.body.accessToken,
        user: res.body.user,
        cookies: res.headers["set-cookie"],
    };
}

function extractAgentName(systemPrompt = "") {
    const match = String(systemPrompt).match(/You are ([^,.(\n]+)/i);
    return match ? match[1].trim() : "Agent";
}

test.beforeEach(() => {
    resetLocalStore(null);
    setTestAIProvider(null);
    setTestImageProvider(null);
});

test.after(() => {
    setTestAIProvider(null);
    setTestImageProvider(null);
});

test("MVP-1 & 2: Multiple AI agents CRUD, pause/resume, per-agent activity, and persistent SSE chats with search & attachments", async () => {
    const app = createApp();
    setTestAIProvider({
        async generate({ systemInstruction, messages }) {
            const agentName = extractAgentName(systemInstruction);
            const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content || "";
            return {
                text: `[${agentName}] Reply to: ${lastUser.slice(0, 80)}`,
                toolCalls: [],
                usage: { inputTokens: 24, outputTokens: 16, totalTokens: 40 },
            };
        },
    });

    const { token } = await registerUser(app, { name: "Maya Lead", email: "maya@greatbot.test" });

    // Create 3 distinct agents with different models & tool sets
    const researchRes = await request(app)
        .post("/api/v1/agents")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            name: "Research Scout",
            role: "Web Researcher",
            description: "Finds verified sources across the web.",
            instructions: "Always cite sources clearly.",
            modelConfig: { provider: "gemini", model: "gemini-4-hydrogen" },
            enabledTools: { webSearch: true, browserAutomation: true, reportGeneration: true },
        });
    assert.equal(researchRes.status, 201);
    const researchAgent = researchRes.body.agent;

    const writerRes = await request(app)
        .post("/api/v1/agents")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            name: "Report Writer",
            role: "Technical Writer",
            description: "Synthesizes executive reports.",
            instructions: "Produce structured markdown and PDF reports.",
            modelConfig: { provider: "openai", model: "gpt-4o-mini" },
            enabledTools: { reportGeneration: true, memoryTools: true },
        });
    assert.equal(writerRes.status, 201);
    const writerAgent = writerRes.body.agent;

    const designerRes = await request(app)
        .post("/api/v1/agents")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            name: "Visual Studio",
            role: "Creative Designer",
            description: "Creates bespoke visual assets.",
            instructions: "Generate sharp visual illustrations.",
            modelConfig: { provider: "gemini", model: "gemini-4-hydrogen", imageProvider: "openai_images", imageModel: "gpt-image-1" },
            enabledTools: { imageGeneration: true },
        });
    assert.equal(designerRes.status, 201);
    const designerAgent = designerRes.body.agent;

    // Pause and resume an agent, verifying paused agent blocks chat
    const pauseRes = await request(app)
        .post(`/api/v1/agents/${designerAgent._id}/toggle`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF);
    assert.equal(pauseRes.status, 200);
    assert.equal(pauseRes.body.agent.status, "paused");

    const blockedChat = await request(app)
        .post(`/api/v1/conversations/agent/${designerAgent._id}/messages`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ content: "Hello while paused" });
    assert.equal(blockedChat.status, 400);

    const resumeRes = await request(app)
        .post(`/api/v1/agents/${designerAgent._id}/toggle`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF);
    assert.equal(resumeRes.status, 200);
    assert.equal(resumeRes.body.agent.status, "active");

    // Upload a valid attachment and reference it inside an SSE streaming chat with Research Scout
    const uploadRes = await request(app)
        .post("/api/v1/files/upload")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            filename: "brief.txt",
            base64Content: Buffer.from("Target market: AI Agent Orchestration 2026", "utf8").toString("base64"),
            folder: "uploads",
        });
    assert.equal(uploadRes.status, 201);
    const attachmentId = uploadRes.body.file._id;

    const streamRes = await request(app)
        .post(`/api/v1/conversations/agent/${researchAgent._id}/messages/stream`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            content: "Analyze the attached brief on agent orchestration benchmarks.",
            attachmentIds: [attachmentId],
        });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers["content-type"], /text\/event-stream/);
    assert.match(streamRes.text, /event: chunk/);
    assert.match(streamRes.text, /event: done/);
    assert.match(streamRes.text, /Research Scout/);

    // Chat separately with Writer Agent and confirm conversations stay isolated per agent
    const writerChat = await request(app)
        .post(`/api/v1/conversations/agent/${writerAgent._id}/messages`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ content: "Draft an executive outline for our quarterly board memo." });
    assert.equal(writerChat.status, 201);
    assert.match(writerChat.body.assistantMessage.content, /Report Writer/);

    // Return to Research Scout conversation and confirm persistence + attachment metadata
    const researchHistory = await request(app)
        .get(`/api/v1/conversations/agent/${researchAgent._id}`)
        .set("Authorization", `Bearer ${token}`);
    assert.equal(researchHistory.status, 200);
    assert.equal(researchHistory.body.messages.length, 2);
    assert.equal(researchHistory.body.messages[0].attachments.length, 1);
    assert.equal(researchHistory.body.messages[0].attachments[0].name, "brief.txt");

    // Search conversations across messages
    const searchRes = await request(app)
        .get("/api/v1/conversations?q=benchmarks")
        .set("Authorization", `Bearer ${token}`);
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.body.matches.length >= 1);
    assert.equal(searchRes.body.conversations.length, 1);

    // Escalate chat to background task
    const escalateRes = await request(app)
        .post(`/api/v1/conversations/agent/${writerAgent._id}/escalate-task`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ objective: "Prepare Q3 board memo summary" });
    assert.equal(escalateRes.status, 201);
    const escalated = await waitForTaskStatus(app, token, escalateRes.body.task._id, STATES.COMPLETED);
    assert.equal(escalated.task.status, STATES.COMPLETED);

    // Per-agent activity endpoint returns activity scoped to that agent
    const agentActivity = await request(app)
        .get(`/api/v1/agents/${writerAgent._id}/activity`)
        .set("Authorization", `Bearer ${token}`);
    assert.equal(agentActivity.status, 200);
    assert.ok(agentActivity.body.events.length >= 1);
    assert.ok(agentActivity.body.events.every((e) => String(e.agentId) === String(writerAgent._id)));
});

test("MVP-3: Multi-agent coordination with subtask dependencies, cycle detection, scoped handoff, reassignment, and Socket.IO updates", async () => {
    const app = createApp();
    const server = http.createServer(app);
    initSocketServer(server, ["http://localhost:3000"]);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();

    let socket = null;
    const receivedEvents = [];

    try {
        // Unit-check cycle detection directly
        assert.equal(
            detectDependencyCycle([
                { _id: "a", dependsOn: ["b"] },
                { _id: "b", dependsOn: ["a"] },
            ]),
            true
        );
        assert.equal(
            detectDependencyCycle([
                { _id: "research", dependsOn: [] },
                { _id: "synthesis", dependsOn: ["research"] },
            ]),
            false
        );

        const executionOrder = [];
        setTestAIProvider({
            async generate({ systemInstruction, messages }) {
                const agentName = extractAgentName(systemInstruction);
                const fullPrompt = messages.map((m) => String(m.content || "")).join("\n");
                executionOrder.push(agentName);
                if (agentName === "Editorial Agent" || fullPrompt.includes("Synthesize market findings")) {
                    // Verify scoped handoff from upstream subtask was provided
                    const receivedUpstream = fullPrompt.includes("KEY_FINDING_ALPHA");
                    return {
                        text: receivedUpstream
                            ? "SYNTHESIS_OK: Confirmed 3.4x enterprise agent adoption growth."
                            : "MISSING_UPSTREAM_CONTEXT",
                        toolCalls: [],
                    };
                }
                if (agentName === "Scout Agent" || fullPrompt.includes("Gather market metrics")) {
                    return {
                        text: "KEY_FINDING_ALPHA: Enterprise agent adoption grew 3.4x in 2026.",
                        toolCalls: [],
                    };
                }
                return {
                    text: "Coordinated final executive deliverable combining Research & Writer outputs.",
                    toolCalls: [],
                };
            },
        });

        const { token } = await registerUser(app, { name: "Kai Coordinator", email: "kai@greatbot.test" });

        // Connect authenticated Socket.IO client
        socket = createSocketClient(`http://127.0.0.1:${port}`, {
            path: "/socket.io",
            auth: { token },
            transports: ["websocket"],
        });
        await new Promise((resolve, reject) => {
            socket.once("connected", resolve);
            socket.once("connect_error", reject);
            setTimeout(() => reject(new Error("Socket connect timeout")), 3000);
        });
        socket.on("task:updated", (payload) => receivedEvents.push({ event: "task:updated", payload }));
        socket.on("activity:created", (payload) => receivedEvents.push({ event: "activity:created", payload }));

        const r1 = await request(app)
            .post("/api/v1/agents")
            .set("Authorization", `Bearer ${token}`)
            .set(CSRF)
            .send({ name: "Scout Agent", role: "Researcher", instructions: "Collect facts." });
        const r2 = await request(app)
            .post("/api/v1/agents")
            .set("Authorization", `Bearer ${token}`)
            .set(CSRF)
            .send({ name: "Editorial Agent", role: "Writer", instructions: "Write briefings." });
        const r3 = await request(app)
            .post("/api/v1/agents")
            .set("Authorization", `Bearer ${token}`)
            .set(CSRF)
            .send({ name: "Backup Analyst", role: "Analyst", instructions: "Assist when reassigned." });

        const scoutId = r1.body.agent._id;
        const writerId = r2.body.agent._id;
        const backupId = r3.body.agent._id;

        // Cyclic dependency graph must be rejected with HTTP 400
        const cycleRes = await request(app)
            .post("/api/v1/tasks")
            .set("Authorization", `Bearer ${token}`)
            .set(CSRF)
            .send({
                agentId: scoutId,
                title: "Invalid Cyclic Objective",
                objective: "Should fail cycle validation",
                orchestrationMode: "multi_agent",
                subtasks: [
                    { key: "s1", title: "Step 1", objective: "Do 1", agentId: scoutId, dependsOnKeys: ["s2"] },
                    { key: "s2", title: "Step 2", objective: "Do 2", agentId: writerId, dependsOnKeys: ["s1"] },
                ],
            });
        assert.equal(cycleRes.status, 400);
        assert.match(cycleRes.body.error, /circular|cycle/i);

        // Valid multi-agent objective with dependent subtasks across two agents
        const multiRes = await request(app)
            .post("/api/v1/tasks")
            .set("Authorization", `Bearer ${token}`)
            .set(CSRF)
            .send({
                agentId: scoutId,
                title: "2026 Market Launch Dossier",
                objective: "Research enterprise agent adoption and synthesize an executive launch dossier.",
                priority: "high",
                orchestrationMode: "multi_agent",
                subtasks: [
                    {
                        key: "research",
                        title: "Gather market metrics",
                        objective: "Gather market metrics for 2026 enterprise agents.",
                        agentId: scoutId,
                    },
                    {
                        key: "synthesis",
                        title: "Synthesize market findings",
                        objective: "Synthesize market findings into executive recommendations.",
                        agentId: writerId,
                        dependsOnKeys: ["research"],
                    },
                ],
            });
        assert.equal(multiRes.status, 201);
        const parentId = multiRes.body.task._id;
        assert.equal(multiRes.body.subtasks.length, 2);

        const finishedParent = await waitForTaskStatus(app, token, parentId, STATES.COMPLETED, 8000);
        assert.equal(finishedParent.task.status, STATES.COMPLETED);
        assert.equal(finishedParent.task.progress, 100);
        assert.equal(finishedParent.subtasks.length, 2);

        const researchSub = finishedParent.subtasks.find((s) => s.title === "Gather market metrics");
        const synthesisSub = finishedParent.subtasks.find((s) => s.title === "Synthesize market findings");
        assert.equal(researchSub.status, STATES.COMPLETED);
        assert.equal(synthesisSub.status, STATES.COMPLETED);
        assert.match(synthesisSub.finalResult, /SYNTHESIS_OK/);
        assert.ok(executionOrder.indexOf("Scout Agent") < executionOrder.indexOf("Editorial Agent"));

        // Reassign a task to Backup Analyst and verify reassignment history + activity event
        const reassignRes = await request(app)
            .patch(`/api/v1/tasks/${synthesisSub._id}/reassign`)
            .set("Authorization", `Bearer ${token}`)
            .set(CSRF)
            .send({ agentId: backupId, reason: "Follow-up polish" });
        assert.equal(reassignRes.status, 200);
        assert.equal(String(reassignRes.body.task.agentId), String(backupId));
        assert.equal(reassignRes.body.task.reassignmentHistory.length, 1);

        // Verify live Socket.IO events were delivered to authenticated user room
        await new Promise((r) => setTimeout(r, 120));
        assert.ok(receivedEvents.some((e) => e.event === "task:updated"));
        assert.ok(receivedEvents.some((e) => e.event === "activity:created"));

        // Activity log filtering by taskId, agentId, eventType, status, and date range
        const todayStart = new Date(Date.now() - 3600_000).toISOString();
        const todayEnd = new Date(Date.now() + 3600_000).toISOString();
        const filteredActivity = await request(app)
            .get(`/api/v1/activity?taskId=${parentId}&from=${encodeURIComponent(todayStart)}&to=${encodeURIComponent(todayEnd)}`)
            .set("Authorization", `Bearer ${token}`);
        assert.equal(filteredActivity.status, 200);
        assert.ok(filteredActivity.body.events.length >= 2);
    } finally {
        if (socket) socket.disconnect();
        await new Promise((resolve) => server.close(resolve));
    }
});

test("MVP-4: Detailed structured report generation in all 6 formats (md, pdf, docx, html, csv, json) with preview, rename, download, and delete", async () => {
    const app = createApp();
    const { token } = await registerUser(app, { name: "Elena Analyst", email: "elena@greatbot.test" });

    const basePayload = {
        title: "AI Platform Benchmark <2026>",
        folder: "research",
        tags: ["benchmark", "q3"],
        executiveSummary: "Autonomous workflows reduced manual triage by 62%.",
        sections: [{ heading: "Architecture Overview", content: "Shared runtime with bounded multi-agent DAG." }],
        tables: [
            {
                title: "Latency Benchmarks",
                headers: ["Engine", "P95 ms", "Status"],
                rows: [
                    ["GreatBot Worker", 142, "Pass"],
                    ["Legacy Script", 980, "Slow"],
                ],
            },
        ],
        findings: ["Subtask checkpointing prevented lost work across worker restarts."],
        references: [
            { title: "Official Spec", url: "https://example.com/spec" },
            { title: "Unsafe Link", url: "javascript:alert(1)" },
        ],
        conclusions: "Ready for broad rollout.",
    };

    const formats = ["md", "pdf", "docx", "html", "csv", "json"];
    const createdIds = [];

    for (const format of formats) {
        const res = await request(app)
            .post("/api/v1/reports")
            .set("Authorization", `Bearer ${token}`)
            .set(CSRF)
            .send({ ...basePayload, format });
        assert.equal(res.status, 201, `Format ${format} failed: ${JSON.stringify(res.body)}`);
        assert.equal(res.body.report.format, format);
        assert.ok(res.body.file._id);
        createdIds.push({ format, reportId: res.body.report._id, fileId: res.body.file._id });

        // Download actual file bytes and verify authentic format signatures
        const dl = await request(app)
            .get(`/api/v1/files/${res.body.file._id}/download`)
            .set("Authorization", `Bearer ${token}`)
            .buffer(true)
            .parse((resStream, cb) => {
                const chunks = [];
                resStream.on("data", (c) => chunks.push(c));
                resStream.on("end", () => cb(null, Buffer.concat(chunks)));
            });
        assert.equal(dl.status, 200);
        assert.ok(Buffer.isBuffer(dl.body) && dl.body.length > 20);

        if (format === "pdf") {
            assert.equal(dl.body.subarray(0, 4).toString("utf8"), "%PDF");
        } else if (format === "docx") {
            // DOCX is a valid ZIP archive starting with PK\x03\x04
            assert.equal(dl.body[0], 0x50);
            assert.equal(dl.body[1], 0x4b);
            assert.equal(dl.body[2], 0x03);
            assert.equal(dl.body[3], 0x04);
        } else if (format === "html") {
            const htmlText = dl.body.toString("utf8");
            // Verify HTML escaping & unsafe javascript: URL stripping
            assert.match(htmlText, /&lt;2026&gt;/);
            assert.equal(htmlText.includes("javascript:alert"), false);
            assert.match(htmlText, /https:\/\/example\.com\/spec/);
        } else if (format === "csv") {
            assert.match(dl.body.toString("utf8"), /GreatBot Worker,142,Pass/);
        } else if (format === "json") {
            const parsed = JSON.parse(dl.body.toString("utf8"));
            assert.equal(parsed.title, basePayload.title);
            assert.equal(parsed.tables.length, 1);
        } else if (format === "md") {
            assert.match(dl.body.toString("utf8"), /# AI Platform Benchmark/);
        }
    }

    // List, filter by format, rename/organize, and delete
    const listPdf = await request(app)
        .get("/api/v1/reports?format=pdf")
        .set("Authorization", `Bearer ${token}`);
    assert.equal(listPdf.status, 200);
    assert.equal(listPdf.body.reports.length, 1);

    const mdEntry = createdIds.find((x) => x.format === "md");
    const renameRes = await request(app)
        .patch(`/api/v1/reports/${mdEntry.reportId}`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ title: "Renamed Q3 Benchmark", folder: "executive" });
    assert.equal(renameRes.status, 200);
    assert.equal(renameRes.body.report.title, "Renamed Q3 Benchmark");
    assert.equal(renameRes.body.report.folder, "executive");

    const previewRes = await request(app)
        .get(`/api/v1/files/${mdEntry.fileId}/preview`)
        .set("Authorization", `Bearer ${token}`);
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.body.previewType, "markdown");
    assert.match(previewRes.body.text, /Architecture Overview/);

    const delRes = await request(app)
        .delete(`/api/v1/reports/${mdEntry.reportId}`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF);
    assert.equal(delRes.status, 200);
});

test("MVP-5 & 6: Dedicated image generation, strict separation from text-only models, file upload validation, and multi-model registry/defaults", async () => {
    const app = createApp();

    // Configure isolated test image adapter matching imageRouter contract
    setTestImageProvider({
        async generate({ provider, model, prompt }) {
            return {
                providerId: provider === "auto" ? "openai_images" : provider,
                modelId: model || "gpt-image-1",
                mimeType: "image/png",
                format: "png",
                buffer: VALID_PNG_BUFFER,
                revisedPrompt: prompt,
            };
        },
    });

    const { token: tokenA } = await registerUser(app, { name: "Nora Creator", email: "nora@greatbot.test" });
    const { token: tokenB } = await registerUser(app, { name: "Omar Other", email: "omar@greatbot.test" });

    // 1. Models & Providers registry returns separate text & image catalogs + updates routing defaults
    const modelsRes = await request(app).get("/api/v1/models").set("Authorization", `Bearer ${tokenA}`);
    assert.equal(modelsRes.status, 200);
    assert.ok(Array.isArray(modelsRes.body.textProviders) && modelsRes.body.textProviders.length >= 4);
    assert.ok(Array.isArray(modelsRes.body.imageProviders) && modelsRes.body.imageProviders.length >= 3);

    const patchDefaults = await request(app)
        .patch("/api/v1/models/defaults")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({
            defaultProvider: "gemini",
            defaultModel: "gemini-4-hydrogen",
            defaultImageProvider: "openai_images",
            defaultImageModel: "gpt-image-1",
        });
    assert.equal(patchDefaults.status, 200);
    assert.equal(patchDefaults.body.defaults.defaultImageProvider, "openai_images");

    // 2. Reject text-only model passed to image generation endpoint
    const badImageModel = await request(app)
        .post("/api/v1/files/generate-image")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({
            prompt: "Minimalist geometric architecture diagram",
            provider: "gemini_images",
            model: "gemini-4-hydrogen",
        });
    assert.equal(badImageModel.status, 400);
    assert.match(badImageModel.body.error, /text-only model|image-capable/i);

    // 3. Valid dedicated image generation -> saved in Files, downloadable PNG, inline base64 preview, usage tracked
    const genImg = await request(app)
        .post("/api/v1/files/generate-image")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({
            prompt: "Clean dark dashboard wireframe concept",
            provider: "openai_images",
            model: "gpt-image-1",
            filename: "dashboard-concept",
            folder: "design",
        });
    assert.equal(genImg.status, 201, `Image generation failed: ${JSON.stringify(genImg.body)}`);
    const imageFileId = genImg.body.file._id;
    assert.equal(genImg.body.file.category, "image");
    assert.equal(genImg.body.file.provider, "openai_images");

    const imgPreview = await request(app)
        .get(`/api/v1/files/${imageFileId}/preview`)
        .set("Authorization", `Bearer ${tokenA}`);
    assert.equal(imgPreview.status, 200);
    assert.equal(imgPreview.body.previewType, "image");
    assert.match(imgPreview.body.dataUrl, /^data:image\/png;base64,/);

    // Confirm usage recorded in modelProviders collection
    const modelsAfter = await request(app).get("/api/v1/models").set("Authorization", `Bearer ${tokenA}`);
    assert.ok(modelsAfter.body.usage.some((u) => u.providerId === "openai_images" && u.requestCount >= 1));

    // 4. Upload validation: valid PNG accepted, spoofed PNG magic bytes rejected, dangerous .exe rejected
    const validUpload = await request(app)
        .post("/api/v1/files/upload")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({
            filename: "logo-sample.png",
            base64Content: VALID_PNG_BASE64,
            folder: "brand",
        });
    assert.equal(validUpload.status, 201);
    const uploadedId = validUpload.body.file._id;

    // Rename & organize uploaded file
    const renameFile = await request(app)
        .patch(`/api/v1/files/${uploadedId}`)
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({ originalName: "brand-mark.png", folder: "approved-assets", tags: ["brand", "v2"] });
    assert.equal(renameFile.status, 200);
    assert.equal(renameFile.body.file.originalName, "brand-mark.png");
    assert.equal(renameFile.body.file.folder, "approved-assets");

    const spoofedPng = await request(app)
        .post("/api/v1/files/upload")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({
            filename: "fake.png",
            base64Content: Buffer.from("not actually a png file", "utf8").toString("base64"),
        });
    assert.equal(spoofedPng.status, 400);
    assert.match(spoofedPng.body.error, /do not match|signature|format/i);

    const blockedExe = await request(app)
        .post("/api/v1/files/upload")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({
            filename: "payload.exe",
            base64Content: Buffer.from("MZ...", "utf8").toString("base64"),
        });
    assert.equal(blockedExe.status, 400);
    assert.match(blockedExe.body.error, /Unsupported file extension/i);

    // 5. Strict cross-tenant isolation across files, reports, and usage
    const crossDownload = await request(app)
        .get(`/api/v1/files/${imageFileId}/download`)
        .set("Authorization", `Bearer ${tokenB}`);
    assert.equal(crossDownload.status, 404);

    const crossPreview = await request(app)
        .get(`/api/v1/files/${imageFileId}/preview`)
        .set("Authorization", `Bearer ${tokenB}`);
    assert.equal(crossPreview.status, 404);

    const crossRename = await request(app)
        .patch(`/api/v1/files/${uploadedId}`)
        .set("Authorization", `Bearer ${tokenB}`)
        .set(CSRF)
        .send({ originalName: "stolen.png" });
    assert.equal(crossRename.status, 404);

    const repA = await request(app)
        .post("/api/v1/reports")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({ title: "Private Strategy Report", format: "md", executiveSummary: "Confidential." });
    assert.equal(repA.status, 201);

    const crossReport = await request(app)
        .get(`/api/v1/reports/${repA.body.report._id}`)
        .set("Authorization", `Bearer ${tokenB}`);
    assert.equal(crossReport.status, 404);

    // 6. Stale worker task recovery with checkpoint requeues cleanly
    const recoveredTask = await repos.tasks.create({
        userId: (await repos.users.findOne({ email: "nora@greatbot.test" }))._id,
        agentId: "agent-placeholder",
        title: "Stale Multi-Agent Task",
        objective: "Resume cleanly",
        orchestrationMode: "multi_agent",
        status: STATES.RUNNING,
        leaseOwner: "worker-crashed",
        leaseExpiresAt: new Date(Date.now() - 30_000).toISOString(),
        checkpoint: { stepIndex: 1, messages: [{ role: "user", content: "Resume cleanly" }] },
        retryCount: 0,
        maxRetries: 2,
    });
    const requeued = [];
    const results = await recoverStaleTasks(async (id) => requeued.push(id));
    assert.equal(results.length, 1);
    assert.equal(results[0].action, "requeued");
    assert.equal(requeued[0], recoveredTask._id);
});
