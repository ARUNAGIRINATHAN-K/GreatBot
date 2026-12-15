import express from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { env } from "../config/env.js";
import { getDatabaseMode } from "../config/database.js";
import { repos } from "../db/repositories.js";
import {
    clearRefreshCookie,
    getRefreshCookie,
    requireAuth,
    sanitizeUser,
    setRefreshCookie,
    signAccessToken,
    signRefreshToken,
    verifyCsrfHeader,
    verifyRefreshToken,
} from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { authRateLimiter } from "../middleware/rateLimit.js";
import { recordActivity } from "../modules/activity/activityService.js";

const router = express.Router();

const registerSchema = z.object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
    email: z.string().trim().email("Please enter a valid email address").max(160),
    password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

const loginSchema = z.object({
    email: z.string().trim().email("Please enter a valid email address"),
    password: z.string().min(1, "Password is required"),
});

router.post("/register", authRateLimiter, validateBody(registerSchema), async (req, res, next) => {
    try {
        const { name, email, password } = req.validatedBody;
        const normalizedEmail = email.toLowerCase();

        const existing = await repos.users.findOne({ email: normalizedEmail });
        if (existing) {
            return res.status(409).json({ error: "An account with this email already exists." });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const user = await repos.users.create({
            name,
            email: normalizedEmail,
            passwordHash,
            status: "active",
            preferences: {
                defaultProvider: "auto",
                defaultModel: "gemini-4-hydrogen",
                timezone: "UTC",
                autoExtractMemory: true,
                minMemoryImportance: 0.4,
                notifyOnCompletion: true,
                notifyOnApproval: true,
                notifyOnFailure: true,
                defaultToolPolicies: {},
            },
            authMeta: {
                lastLoginAt: new Date().toISOString(),
                tokenVersion: 0,
            },
        });

        const accessToken = signAccessToken(user);
        const refreshToken = signRefreshToken(user);
        setRefreshCookie(req, res, refreshToken);

        await recordActivity({
            userId: user._id,
            eventType: "auth.registered",
            severity: "success",
            description: `Account created for ${user.email}`,
        });

        return res.status(201).json({
            accessToken,
            user: sanitizeUser(user),
        });
    } catch (err) {
        return next(err);
    }
});

router.post("/login", authRateLimiter, validateBody(loginSchema), async (req, res, next) => {
    try {
        const { email, password } = req.validatedBody;
        const user = await repos.users.findOne({ email: email.toLowerCase() });
        if (!user || !user.passwordHash) {
            const msg =
                env.isVercel && getDatabaseMode() !== "mongodb"
                    ? "Invalid email or password. (Server is missing MONGODB_URI, so accounts are not persisted across serverless instances.)"
                    : "Invalid email or password.";
            return res.status(401).json({ error: msg });
        }
        if (user.status === "suspended") {
            return res.status(403).json({ error: "Account is suspended." });
        }

        const valid = await bcrypt.compare(password, user.passwordHash);
        if (!valid) {
            return res.status(401).json({ error: "Invalid email or password." });
        }

        const updated = await repos.users.updateOne(
            { _id: user._id },
            { $set: { "authMeta.lastLoginAt": new Date().toISOString() } }
        );

        const accessToken = signAccessToken(updated || user);
        const refreshToken = signRefreshToken(updated || user);
        setRefreshCookie(req, res, refreshToken);

        await recordActivity({
            userId: user._id,
            eventType: "auth.login",
            description: `Signed in as ${user.email}`,
        });

        return res.json({
            accessToken,
            user: sanitizeUser(updated || user),
        });
    } catch (err) {
        return next(err);
    }
});

router.post("/session", authRateLimiter, verifyCsrfHeader, async (req, res) => {
    try {
        const token = getRefreshCookie(req);
        if (!token) {
            return res.json({ authenticated: false, accessToken: null, user: null });
        }
        const payload = verifyRefreshToken(token);
        const user = await repos.users.findById(payload.sub);
        if (!user || user.status === "suspended" || (user.authMeta?.tokenVersion || 0) !== (payload.tv || 0)) {
            clearRefreshCookie(req, res);
            return res.json({ authenticated: false, accessToken: null, user: null });
        }

        const accessToken = signAccessToken(user);
        const nextRefresh = signRefreshToken(user);
        setRefreshCookie(req, res, nextRefresh);
        return res.json({ authenticated: true, accessToken, user: sanitizeUser(user) });
    } catch {
        clearRefreshCookie(req, res);
        return res.json({ authenticated: false, accessToken: null, user: null });
    }
});

router.post("/refresh", authRateLimiter, verifyCsrfHeader, async (req, res) => {
    try {
        const token = getRefreshCookie(req);
        if (!token) {
            return res.status(401).json({ error: "No refresh session available." });
        }
        const payload = verifyRefreshToken(token);
        const user = await repos.users.findById(payload.sub);
        if (!user || user.status === "suspended") {
            clearRefreshCookie(req, res);
            return res.status(401).json({ error: "Invalid session." });
        }
        if ((user.authMeta?.tokenVersion || 0) !== (payload.tv || 0)) {
            clearRefreshCookie(req, res);
            return res.status(401).json({ error: "Session revoked." });
        }

        const accessToken = signAccessToken(user);
        const nextRefresh = signRefreshToken(user);
        setRefreshCookie(req, res, nextRefresh);

        return res.json({ accessToken, user: sanitizeUser(user) });
    } catch {
        clearRefreshCookie(req, res);
        return res.status(401).json({ error: "Refresh token expired or invalid." });
    }
});

router.post("/logout", verifyCsrfHeader, async (req, res) => {
    try {
        const refreshToken = getRefreshCookie(req);
        if (refreshToken) {
            const payload = verifyRefreshToken(refreshToken);
            const user = await repos.users.findById(payload.sub);
            if (user) {
                const nextVersion = (user.authMeta?.tokenVersion || 0) + 1;
                await repos.users.updateOne(
                    { _id: user._id },
                    { $set: { "authMeta.tokenVersion": nextVersion } }
                );
            }
        }
    } catch {
        // Ignore expired or invalid cookie on logout — still clear cookie
    }
    clearRefreshCookie(req, res);
    return res.json({ success: true });
});

router.get("/me", requireAuth, async (req, res) => {
    return res.json({ user: req.user });
});

export default router;
