import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { repos } from "../db/repositories.js";

const REFRESH_COOKIE_NAME = "greatbot_refresh";

export function signAccessToken(user) {
    return jwt.sign(
        {
            sub: String(user._id),
            email: user.email,
            tv: user.authMeta?.tokenVersion || 0,
            type: "access",
        },
        env.jwtAccessSecret,
        { expiresIn: env.jwtAccessTtl }
    );
}

export function signRefreshToken(user) {
    return jwt.sign(
        {
            sub: String(user._id),
            tv: user.authMeta?.tokenVersion || 0,
            type: "refresh",
        },
        env.jwtRefreshSecret,
        { expiresIn: env.jwtRefreshTtl }
    );
}

export function verifyAccessToken(token) {
    const decoded = jwt.verify(token, env.jwtAccessSecret);
    if (decoded.type !== "access") {
        throw new Error("Invalid token type");
    }
    return decoded;
}

export function verifyRefreshToken(token) {
    const decoded = jwt.verify(token, env.jwtRefreshSecret);
    if (decoded.type !== "refresh") {
        throw new Error("Invalid refresh token type");
    }
    return decoded;
}

function isSecureRequest(req) {
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    return proto === "https" || env.isProd;
}

export function setRefreshCookie(req, res, refreshToken) {
    const secure = isSecureRequest(req);
    const parts = [
        `${REFRESH_COOKIE_NAME}=${encodeURIComponent(refreshToken)}`,
        "Path=/api/v1/auth",
        "HttpOnly",
        `Max-Age=${7 * 24 * 60 * 60}`,
    ];
    if (secure) {
        parts.push("Secure", "SameSite=None", "Partitioned");
    } else {
        parts.push("SameSite=Lax");
    }
    res.setHeader("Set-Cookie", parts.join("; "));
}

export function clearRefreshCookie(req, res) {
    const secure = isSecureRequest(req);
    const parts = [
        `${REFRESH_COOKIE_NAME}=`,
        "Path=/api/v1/auth",
        "HttpOnly",
        "Max-Age=0",
    ];
    if (secure) {
        parts.push("Secure", "SameSite=None", "Partitioned");
    } else {
        parts.push("SameSite=Lax");
    }
    res.setHeader("Set-Cookie", parts.join("; "));
}

export function getRefreshCookie(req) {
    return req.cookies?.[REFRESH_COOKIE_NAME] || "";
}

// Verify Origin or custom header on cookie-authenticated auth mutations
export function verifyCsrfHeader(req, res, next) {
    const customHeader = req.headers["x-requested-with"];
    if (customHeader === "GreatBot-Client") {
        return next();
    }
    const origin = req.headers.origin;
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    if (origin && host) {
        try {
            const originHost = new URL(origin).host;
            if (originHost === host) return next();
        } catch {
            // Fall through to reject
        }
    }
    return res.status(403).json({ error: "CSRF validation failed" });
}

export function sanitizeUser(user) {
    if (!user) return null;
    return {
        id: String(user._id),
        _id: String(user._id),
        name: user.name,
        email: user.email,
        status: user.status || "active",
        preferences: user.preferences || {},
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
    };
}

export async function requireAuth(req, res, next) {
    try {
        const authHeader = req.headers.authorization || "";
        const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
        if (!bearerToken) {
            return res.status(401).json({ error: "Authentication required" });
        }

        const payload = verifyAccessToken(bearerToken);
        const user = await repos.users.findById(payload.sub);
        if (!user || user.status === "suspended") {
            return res.status(401).json({ error: "Session is invalid or account is inactive" });
        }
        if ((user.authMeta?.tokenVersion || 0) !== (payload.tv || 0)) {
            return res.status(401).json({ error: "Session has been revoked" });
        }

        req.user = sanitizeUser(user);
        req.userRecord = user;
        return next();
    } catch {
        return res.status(401).json({ error: "Invalid or expired access token" });
    }
}
