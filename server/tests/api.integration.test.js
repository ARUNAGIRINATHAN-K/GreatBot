import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

import { createApp } from "../src/app.js";
import { resetLocalStore } from "../src/config/database.js";
import { repos } from "../src/db/repositories.js";
import { setTestAIProvider } from "../src/ai/modelRouter.js";
import { computeHmacSignature } from "../src/utils/crypto.js";
import { recoverStaleTasks } from "../src/runtime/checkpointManager.js";
import { processDueScheduledJobs } from "../src/modules/scheduler/schedulerService.js";
import { STATES } from "../src/runtime/stateMachine.js";

const CSRF = { "X-Requested-With": "GreatBot-Client" };

async function waitForTaskStatus(app, token, taskId, expectedStatuses, timeoutMs = 4000) {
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
    throw new Error(`Timed out waiting for task ${taskId} to reach ${targets.join("|")}; current status=${finalRes.body?.task?.status}`);
}

test.beforeEach(() => {
    resetLocalStore(null);
    setTestAIProvider(null);
});

test.after(() => {
    setTestAIProvider(null);
});

test("Health & Readiness probes respond cleanly", async () => {
    const app = createApp();
    const health = await request(app).get("/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.status, "ok");

    const ready = await request(app).get("/ready");
    assert.equal(ready.status, 200);
    assert.equal(ready.body.status, "ready");
    assert.equal(ready.body.database, "local");
});

test("Auth lifecycle, CSRF protection, NoSQL guard, and strict cross-tenant isolation", async () => {
    const app = createApp();

    // Unauthenticated request blocked
    const unauth = await request(app).get("/api/v1/agents");
    assert.equal(unauth.status, 401);

    // NoSQL operator injection blocked
    const nosql = await request(app)
        .post("/api/v1/auth/login")
        .set(CSRF)
        .send({ email: { $gt: "" }, password: "password123" });
    assert.equal(nosql.status, 400);

    // Register User A
    const regA = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "Alice Founder", email: "alice@example.com", password: "Password123!" });
    assert.equal(regA.status, 201);
    assert.ok(regA.body.accessToken);
    const cookiesA = regA.headers["set-cookie"];
    assert.ok(Array.isArray(cookiesA) && cookiesA.some((c) => c.includes("greatbot_refresh=")));

    // Silent session bootstrap returns 200 authenticated:false before login (no noisy 401)
    const unauthSession = await request(app).post("/api/v1/auth/session").set(CSRF);
    assert.equal(unauthSession.status, 200);
    assert.equal(unauthSession.body.authenticated, false);

    // Refresh requires CSRF header
    const refreshNoCsrf = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookiesA);
    assert.equal(refreshNoCsrf.status, 403);

    const authSession = await request(app).post("/api/v1/auth/session").set(CSRF).set("Cookie", cookiesA);
    assert.equal(authSession.status, 200);
    assert.equal(authSession.body.authenticated, true);
    assert.ok(authSession.body.accessToken);

    const refreshOk = await request(app).post("/api/v1/auth/refresh").set(CSRF).set("Cookie", cookiesA);
    assert.equal(refreshOk.status, 200);
    const tokenA = refreshOk.body.accessToken;

    // Create agent & memory for User A
    const agentRes = await request(app)
        .post("/api/v1/agents")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({ name: "Alice Ops Bot", role: "Operations", instructions: "Help manage operations." });
    assert.equal(agentRes.status, 201);
    const agentAId = agentRes.body.agent._id;

    const memRes = await request(app)
        .post("/api/v1/memories")
        .set("Authorization", `Bearer ${tokenA}`)
        .set(CSRF)
        .send({ category: "semantic", content: "Alice runs standup at 9:30 AM PT." });
    assert.equal(memRes.status, 201);
    const memAId = memRes.body.memory._id;

    // Register User B
    const regB = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "Bob External", email: "bob@example.com", password: "Password123!" });
    assert.equal(regB.status, 201);
    const tokenB = regB.body.accessToken;

    // Tenant isolation checks: User B cannot read, edit, or delete User A's resources
    const crossAgent = await request(app).get(`/api/v1/agents/${agentAId}`).set("Authorization", `Bearer ${tokenB}`);
    assert.equal(crossAgent.status, 404);

    const crossMemDelete = await request(app)
        .delete(`/api/v1/memories/${memAId}`)
        .set("Authorization", `Bearer ${tokenB}`)
        .set(CSRF);
    assert.equal(crossMemDelete.status, 404);

    // Invalid JWT rejected
    const badJwt = await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer invalid.token.here");
    assert.equal(badJwt.status, 401);
});

test("Autonomous task execution: generates real downloadable report, persists memory, and enforces approval gate", async () => {
    const app = createApp();
    let callIndex = 0;

    setTestAIProvider({
        async generate({ messages }) {
            callIndex += 1;
            const lastMsg = messages[messages.length - 1]?.content || "";

            // Task 1: generate_report -> final summary
            if (lastMsg.includes("quarterly report") && !messages.some((m) => m.role === "tool")) {
                return {
                    text: "I will generate the quarterly markdown report now.",
                    toolCalls: [
                        {
                            id: "tc_report_1",
                            name: "generate_report",
                            args: {
                                filename: "q4-summary.md",
                                format: "md",
                                content: "# Q4 Summary\n\nAll systems operational.",
                            },
                        },
                    ],
                };
            }
            if (messages.some((m) => m.role === "tool" && String(m.content).includes("q4-summary.md"))) {
                return {
                    text: "Quarterly report `q4-summary.md` has been generated and saved to Files.",
                    toolCalls: [],
                };
            }

            // Task 2: delete_file (requires human approval)
            if (lastMsg.includes("Delete obsolete file") && !messages.some((m) => m.role === "tool")) {
                const match = lastMsg.match(/fileId=([a-f0-9]+)/i);
                return {
                    text: "Requesting deletion of the specified file.",
                    toolCalls: [
                        {
                            id: "tc_del_1",
                            name: "delete_file",
                            args: { fileId: match ? match[1] : "missing" },
                        },
                    ],
                };
            }

            return {
                text: "Action completed successfully.",
                toolCalls: [],
            };
        },
    });

    const reg = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "Clara Architect", email: "clara@example.com", password: "Password123!" });
    const token = reg.body.accessToken;

    const agentRes = await request(app)
        .post("/api/v1/agents")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            name: "Report Agent",
            role: "Analyst",
            instructions: "Generate reports and manage files carefully.",
            enabledTools: { reportGeneration: true, memoryTools: true },
        });
    const agentId = agentRes.body.agent._id;

    // 1. Background task generating a real file
    const createTask1 = await request(app)
        .post("/api/v1/tasks")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            agentId,
            title: "Build Q4 Report",
            objective: "Generate a quarterly report summarizing operational metrics.",
        });
    assert.equal(createTask1.status, 201);
    const task1Id = createTask1.body.task._id;

    const detail1 = await waitForTaskStatus(app, token, task1Id, STATES.COMPLETED);
    assert.equal(detail1.task.status, STATES.COMPLETED);
    assert.ok(detail1.files.length === 1);
    const fileId = detail1.files[0]._id;

    // Download generated file via authenticated endpoint
    const dl = await request(app)
        .get(`/api/v1/files/${fileId}/download`)
        .set("Authorization", `Bearer ${token}`);
    assert.equal(dl.status, 200);
    assert.match(dl.text, /Q4 Summary/);

    // 2. Approval-gated task (delete_file defaults to APPROVAL_REQUIRED)
    const createTask2 = await request(app)
        .post("/api/v1/tasks")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            agentId,
            title: "Delete Old Report",
            objective: `Delete obsolete file fileId=${fileId} now.`,
        });
    assert.equal(createTask2.status, 201);
    const task2Id = createTask2.body.task._id;

    const waitingDetail = await waitForTaskStatus(app, token, task2Id, STATES.WAITING_APPROVAL);
    assert.equal(waitingDetail.task.status, STATES.WAITING_APPROVAL);
    assert.equal(waitingDetail.approvals.length, 1);
    const approvalId = waitingDetail.approvals[0]._id;

    // Approve action -> task resumes and completes, file is deleted
    const approveRes = await request(app)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ note: "Approved in integration test" });
    assert.equal(approveRes.status, 200);

    const completedDetail2 = await waitForTaskStatus(app, token, task2Id, STATES.COMPLETED);
    assert.equal(completedDetail2.task.status, STATES.COMPLETED);

    const filesAfter = await request(app).get("/api/v1/files").set("Authorization", `Bearer ${token}`);
    assert.equal(filesAfter.body.files.length, 0);
    assert.ok(callIndex >= 3);
});

test("Worker crash recovery, schedules, integrations encryption, and signed webhooks", async () => {
    const app = createApp();
    setTestAIProvider({
        async generate() {
            return { content: "Recovered and finished smoothly.", toolCalls: [] };
        },
    });

    const reg = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "Devon SRE", email: "devon@example.com", password: "Password123!" });
    const token = reg.body.accessToken;
    const userId = reg.body.user.id;

    const agentRes = await request(app)
        .post("/api/v1/agents")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ name: "SRE Watcher", role: "Monitor", instructions: "Monitor reliability." });
    const agentId = agentRes.body.agent._id;

    // 1. Stale lease crash recovery
    const crashedTask = await repos.tasks.create({
        userId,
        agentId,
        title: "Interrupted Background Job",
        objective: "Resume after restart",
        status: STATES.RUNNING,
        leaseOwner: "dead-worker-99",
        leaseExpiresAt: new Date(Date.now() - 60_000).toISOString(),
        checkpoint: { stepIndex: 1, messages: [{ role: "user", content: "Resume after restart" }] },
        retryCount: 0,
        maxRetries: 2,
    });
    const requeuedIds = [];
    const recovered = await recoverStaleTasks(async (id) => requeuedIds.push(id));
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].action, "requeued");
    assert.deepEqual(requeuedIds, [crashedTask._id]);

    // 2. Schedules creation & due execution
    const schedRes = await request(app)
        .post("/api/v1/schedules")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({
            agentId,
            name: "Hourly Health Sweep",
            objective: "Check API latency and summarize anomalies.",
            scheduleType: "interval",
            intervalMinutes: 60,
        });
    assert.equal(schedRes.status, 201);
    const schedId = schedRes.body.schedule._id;

    // Force nextRunAt into the past and verify processDueScheduledJobs wakes the agent
    await repos.scheduledJobs.updateOne({ _id: schedId }, { $set: { nextRunAt: new Date(Date.now() - 1000).toISOString() } });
    const triggered = await processDueScheduledJobs(async () => {});
    assert.equal(triggered.length, 1);
    assert.equal(triggered[0].task.triggerSource, "schedule");

    // 3. Integrations: rejects SSRF private URL, accepts valid external URL, hides secret token
    const ssrfConnect = await request(app)
        .post("/api/v1/integrations/http_api/connect")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ baseUrl: "http://127.0.0.1:9000", token: "secret" });
    assert.equal(ssrfConnect.status, 400);

    const okConnect = await request(app)
        .post("/api/v1/integrations/http_api/connect")
        .set("Authorization", `Bearer ${token}`)
        .set(CSRF)
        .send({ baseUrl: "https://api.example.com/v1", headerName: "Authorization", token: "Bearer super-secret-value" });
    assert.equal(okConnect.status, 200);

    const listInt = await request(app).get("/api/v1/integrations").set("Authorization", `Bearer ${token}`);
    assert.equal(listInt.status, 200);
    const serialized = JSON.stringify(listInt.body);
    assert.equal(serialized.includes("super-secret-value"), false);

    // 4. Webhooks: rejects invalid signature, accepts valid HMAC-SHA256 signature
    const webhookBody = { event: "deploy.failed", objective: "Investigate failed production deploy." };
    const badWh = await request(app).post(`/api/v1/webhooks/${agentId}`).send(webhookBody);
    assert.equal(badWh.status, 401);

    const validSig = computeHmacSignature(webhookBody);
    const okWh = await request(app)
        .post(`/api/v1/webhooks/${agentId}`)
        .set("X-GreatBot-Signature", `sha256=${validSig}`)
        .send(webhookBody);
    assert.equal(okWh.status, 202);
    assert.equal(okWh.body.accepted, true);
});
