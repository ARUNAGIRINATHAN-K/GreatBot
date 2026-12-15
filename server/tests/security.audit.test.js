import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

import { createApp, isAllowedOrigin } from "../src/app.js";
import { resetLocalStore } from "../src/config/database.js";
import { LocalStore } from "../src/db/localStore.js";

const CSRF = { "X-Requested-With": "GreatBot-Client" };

test.beforeEach(() => {
    resetLocalStore(null);
});

test("Security Audit: CORS rejects untrusted *.vercel.app and *.run.app origins while allowing same-host", async () => {
    const app = createApp();

    // Untrusted hosted origins must NOT receive Access-Control-Allow-Origin
    const evilVercel = await request(app)
        .get("/health")
        .set("Origin", "https://evil-attacker.vercel.app")
        .set("Host", "greatbot.example.com");
    assert.equal(evilVercel.headers["access-control-allow-origin"], undefined);

    const evilRun = await request(app)
        .get("/health")
        .set("Origin", "https://evil-attacker.run.app")
        .set("Host", "greatbot.example.com");
    assert.equal(evilRun.headers["access-control-allow-origin"], undefined);

    // Same-host origin MUST be allowed (supports self-hosted, Vercel, and preview deployments safely)
    const sameHost = await request(app)
        .get("/health")
        .set("Origin", "https://greatbot.example.com")
        .set("Host", "greatbot.example.com");
    assert.equal(sameHost.headers["access-control-allow-origin"], "https://greatbot.example.com");
    assert.equal(sameHost.headers["access-control-allow-credentials"], "true");

    // Non-HTTP(S) origin schemes must be rejected
    assert.equal(isAllowedOrigin("javascript:alert(1)", { headers: { host: "localhost:3000" } }), false);
});

test("Security Audit: Logout revokes refresh token so stolen cookies cannot mint new sessions", async () => {
    const app = createApp();
    const reg = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "Logout Test", email: "logout@example.com", password: "Password123!" });
    assert.equal(reg.status, 201);

    const cookieHeader = (reg.headers["set-cookie"] || []).map((c) => c.split(";")[0]).join("; ");
    assert.ok(cookieHeader.includes("greatbot_refresh="));

    // Confirm refresh works before logout
    const beforeLogout = await request(app)
        .post("/api/v1/auth/refresh")
        .set(CSRF)
        .set("Cookie", cookieHeader);
    assert.equal(beforeLogout.status, 200);
    assert.ok(beforeLogout.body.accessToken);

    // Logout with the refresh cookie
    const logoutRes = await request(app)
        .post("/api/v1/auth/logout")
        .set(CSRF)
        .set("Cookie", cookieHeader);
    assert.equal(logoutRes.status, 200);

    // Replaying the captured refresh cookie MUST fail with 401 Session revoked
    const replay = await request(app)
        .post("/api/v1/auth/refresh")
        .set(CSRF)
        .set("Cookie", cookieHeader);
    assert.equal(replay.status, 401);
});

test("Security Audit: Password change revokes old tokens and returns fresh token for current device", async () => {
    const app = createApp();
    const reg = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "PW User", email: "pw@example.com", password: "OldPassword123!" });
    assert.equal(reg.status, 201);
    const oldToken = reg.body.accessToken;

    const changeRes = await request(app)
        .post("/api/v1/users/change-password")
        .set("Authorization", `Bearer ${oldToken}`)
        .set(CSRF)
        .send({ currentPassword: "OldPassword123!", newPassword: "NewPassword456!" });
    assert.equal(changeRes.status, 200);
    assert.ok(changeRes.body.accessToken);

    // Old token must now be rejected
    const oldCheck = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${oldToken}`);
    assert.equal(oldCheck.status, 401);

    // Rotated token for current device must work
    const newCheck = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${changeRes.body.accessToken}`);
    assert.equal(newCheck.status, 200);
    assert.equal(newCheck.body.user.email, "pw@example.com");
});

test("Security Audit: Activity filter safely escapes regex metacharacters without 500 errors", async () => {
    const app = createApp();
    const reg = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "Regex User", email: "regex@example.com", password: "Password123!" });
    const token = reg.body.accessToken;

    const res = await request(app)
        .get("/api/v1/activity")
        .query({ eventType: "([a-z+]+)*[invalid" })
        .set("Authorization", `Bearer ${token}`);
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.events));
});

test("Security Audit: Cross-tenant agentId linkage is blocked on memories and reports", async () => {
    const app = createApp();
    const userA = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "User A", email: "usera@example.com", password: "Password123!" });
    const userB = await request(app)
        .post("/api/v1/auth/register")
        .set(CSRF)
        .send({ name: "User B", email: "userb@example.com", password: "Password123!" });

    const agentA = await request(app)
        .post("/api/v1/agents")
        .set("Authorization", `Bearer ${userA.body.accessToken}`)
        .set(CSRF)
        .send({ name: "User A Agent" });
    assert.equal(agentA.status, 201);
    const agentAId = agentA.body.agent._id;

    // User B tries to attach User A's agentId to a memory or report
    const memRes = await request(app)
        .post("/api/v1/memories")
        .set("Authorization", `Bearer ${userB.body.accessToken}`)
        .set(CSRF)
        .send({ content: "Cross tenant attempt", agentId: agentAId });
    assert.equal(memRes.status, 404);

    const repRes = await request(app)
        .post("/api/v1/reports")
        .set("Authorization", `Bearer ${userB.body.accessToken}`)
        .set(CSRF)
        .send({ title: "Cross Tenant Report", format: "md", agentId: agentAId, rawContent: "test" });
    assert.equal(repRes.status, 404);
});

test("Security Audit: LocalStore rejects prototype pollution keys", () => {
    const store = new LocalStore(null);
    const doc = store.create("items", { name: "safe" });
    store.updateOne("items", { _id: doc._id }, { $set: { "__proto__.polluted": true, "constructor.prototype.polluted": true } });
    assert.equal(({}).polluted, undefined);
});
