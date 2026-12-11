// Recursively reject NoSQL operator keys (e.g. $gt, $where, __proto__) in untrusted JSON payloads
export function hasUnsafeKeys(value, depth = 0) {
    if (depth > 12 || value === null || value === undefined || typeof value !== "object") {
        return false;
    }
    if (Array.isArray(value)) {
        return value.some((item) => hasUnsafeKeys(item, depth + 1));
    }
    for (const [k, v] of Object.entries(value)) {
        if (k.startsWith("$") || k === "__proto__" || k === "constructor" || k === "prototype") {
            return true;
        }
        if (hasUnsafeKeys(v, depth + 1)) return true;
    }
    return false;
}

export function blockNoSqlInjection(req, res, next) {
    if (hasUnsafeKeys(req.body) || hasUnsafeKeys(req.query) || hasUnsafeKeys(req.params)) {
        return res.status(400).json({ error: "Invalid request payload characters detected." });
    }
    return next();
}

export function validateBody(schema) {
    return (req, res, next) => {
        const result = schema.safeParse(req.body);
        if (!result.success) {
            const firstIssue = result.error.issues?.[0];
            const field = firstIssue?.path?.join(".") || "input";
            return res.status(400).json({
                error: `${field}: ${firstIssue?.message || "Invalid input"}`,
                details: result.error.issues,
            });
        }
        req.validatedBody = result.data;
        return next();
    };
}

export function parsePagination(query = {}, defaults = { page: 1, limit: 25, maxLimit: 100 }) {
    const page = Math.max(1, Number.parseInt(query.page, 10) || defaults.page);
    const limit = Math.min(defaults.maxLimit, Math.max(1, Number.parseInt(query.limit, 10) || defaults.limit));
    const skip = (page - 1) * limit;
    return { page, limit, skip };
}
