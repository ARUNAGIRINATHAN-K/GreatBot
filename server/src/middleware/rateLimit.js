import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";

const skipInTest = () => env.isTest && process.env.FORCE_RATE_LIMIT !== "1";

export const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipInTest,
    message: { error: "Too many authentication requests. Please try again later." },
});

export const apiRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipInTest,
    message: { error: "Rate limit exceeded. Please slow down." },
});

export const webhookRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipInTest,
    message: { error: "Webhook rate limit exceeded." },
});
