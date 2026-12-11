import { env } from "../config/env.js";

export class HttpError extends Error {
    constructor(statusCode, message, details = undefined) {
        super(message);
        this.statusCode = statusCode;
        this.details = details;
    }
}

export function errorHandler(err, _req, res, _next) {
    if (err.name === "ValidationError") {
        return res.status(400).json({ error: "Validation failed. Please check your inputs." });
    }
    if (err.name === "CastError") {
        return res.status(400).json({ error: "Invalid resource identifier." });
    }
    if (err.code === 11000) {
        return res.status(409).json({ error: "A record with this value already exists." });
    }

    const status = err.statusCode || err.status || 500;
    const isServerErr = status >= 500;

    if (isServerErr && !env.isTest) {
        console.error("[GreatBot ServerError]", err.message);
    }

    return res.status(status).json({
        error: isServerErr ? "An unexpected server error occurred." : err.message,
        ...(err.details ? { details: err.details } : {}),
    });
}
