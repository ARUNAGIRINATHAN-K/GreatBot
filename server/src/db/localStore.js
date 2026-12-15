import fs from "node:fs";
import path from "node:path";
import { createObjectId } from "../utils/crypto.js";

const FORBIDDEN_PATH_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function getByPath(obj, dotPath) {
    if (!obj || typeof obj !== "object") return undefined;
    const parts = dotPath.split(".");
    let cur = obj;
    for (const p of parts) {
        if (FORBIDDEN_PATH_KEYS.has(p)) return undefined;
        if (cur === null || cur === undefined) return undefined;
        cur = cur[p];
    }
    return cur;
}

function setByPath(obj, dotPath, value) {
    const parts = dotPath.split(".");
    if (parts.some((p) => FORBIDDEN_PATH_KEYS.has(p))) return;
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        const key = parts[i];
        if (!cur[key] || typeof cur[key] !== "object") cur[key] = {};
        cur = cur[key];
    }
    cur[parts[parts.length - 1]] = value;
}

function normalizeComparable(v) {
    if (v instanceof Date) return v.getTime();
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) {
        const ts = Date.parse(v);
        if (!Number.isNaN(ts)) return ts;
    }
    return v;
}

function matchesCondition(docValue, cond) {
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof RegExp)) {
        for (const [op, expected] of Object.entries(cond)) {
            if (op === "$in") {
                if (!Array.isArray(expected) || !expected.includes(docValue)) return false;
            } else if (op === "$nin") {
                if (Array.isArray(expected) && expected.includes(docValue)) return false;
            } else if (op === "$ne") {
                if (docValue === expected) return false;
            } else if (op === "$gt") {
                if (docValue === null || docValue === undefined || !(normalizeComparable(docValue) > normalizeComparable(expected))) return false;
            } else if (op === "$gte") {
                if (docValue === null || docValue === undefined || !(normalizeComparable(docValue) >= normalizeComparable(expected))) return false;
            } else if (op === "$lt") {
                if (docValue === null || docValue === undefined || !(normalizeComparable(docValue) < normalizeComparable(expected))) return false;
            } else if (op === "$lte") {
                if (docValue === null || docValue === undefined || !(normalizeComparable(docValue) <= normalizeComparable(expected))) return false;
            } else if (op === "$regex") {
                const flags = cond.$options || "i";
                const re = expected instanceof RegExp ? expected : new RegExp(expected, flags);
                if (!re.test(String(docValue || ""))) return false;
            } else if (op === "$options") {
                continue;
            } else if (op === "$exists") {
                const exists = docValue !== undefined && docValue !== null;
                if (Boolean(expected) !== exists) return false;
            }
        }
        return true;
    }
    if (cond instanceof RegExp) {
        return cond.test(String(docValue || ""));
    }
    if (cond === null) {
        return docValue === null || docValue === undefined;
    }
    return docValue === cond;
}

function matchesFilter(doc, filter = {}) {
    for (const [key, value] of Object.entries(filter)) {
        if (key === "$or" && Array.isArray(value)) {
            if (!value.some((sub) => matchesFilter(doc, sub))) return false;
        } else if (key === "$and" && Array.isArray(value)) {
            if (!value.every((sub) => matchesFilter(doc, sub))) return false;
        } else {
            const docValue = getByPath(doc, key);
            if (!matchesCondition(docValue, value)) return false;
        }
    }
    return true;
}

function clone(obj) {
    return obj === null || obj === undefined ? obj : JSON.parse(JSON.stringify(obj));
}

export class LocalStore {
    constructor(filePath) {
        this.filePath = filePath;
        this.collections = new Map();
        this.load();
    }

    load() {
        if (!this.filePath) return;
        try {
            if (fs.existsSync(this.filePath)) {
                const raw = fs.readFileSync(this.filePath, "utf8");
                const parsed = JSON.parse(raw);
                for (const [name, docs] of Object.entries(parsed || {})) {
                    if (Array.isArray(docs)) {
                        this.collections.set(name, docs);
                    }
                }
            }
        } catch (err) {
            console.warn("[LocalStore] Starting fresh after read error:", err.message);
        }
    }

    persist() {
        if (!this.filePath) return;
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        const serialized = {};
        for (const [name, docs] of this.collections.entries()) {
            serialized[name] = docs;
        }
        const tmpPath = `${this.filePath}.${process.pid}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(serialized, null, 2), "utf8");
        fs.renameSync(tmpPath, this.filePath);
    }

    getCollection(name) {
        if (!this.collections.has(name)) {
            this.collections.set(name, []);
        }
        return this.collections.get(name);
    }

    clearAll() {
        this.collections.clear();
        this.persist();
    }

    create(collection, doc) {
        const list = this.getCollection(collection);
        const now = new Date().toISOString();
        const item = clone({
            _id: doc._id || createObjectId(),
            ...doc,
            createdAt: doc.createdAt || now,
            updatedAt: doc.updatedAt || now,
        });
        list.push(item);
        this.persist();
        return clone(item);
    }

    find(collection, filter = {}, options = {}) {
        const list = this.getCollection(collection);
        let matched = list.filter((d) => matchesFilter(d, filter));
        if (options.sort && typeof options.sort === "object") {
            const sortEntries = Object.entries(options.sort);
            matched = [...matched].sort((a, b) => {
                for (const [field, dir] of sortEntries) {
                    const av = normalizeComparable(getByPath(a, field));
                    const bv = normalizeComparable(getByPath(b, field));
                    if (av === bv) continue;
                    if (av === undefined || av === null) return 1;
                    if (bv === undefined || bv === null) return -1;
                    return (av > bv ? 1 : -1) * (dir >= 0 ? 1 : -1);
                }
                return 0;
            });
        }
        const skip = options.skip || 0;
        const limit = options.limit || 0;
        if (skip > 0) matched = matched.slice(skip);
        if (limit > 0) matched = matched.slice(0, limit);
        return matched.map(clone);
    }

    findOne(collection, filter = {}, options = {}) {
        const results = this.find(collection, filter, { ...options, limit: 1 });
        return results[0] || null;
    }

    count(collection, filter = {}) {
        const list = this.getCollection(collection);
        return list.filter((d) => matchesFilter(d, filter)).length;
    }

    updateOne(collection, filter, update, options = {}) {
        const list = this.getCollection(collection);
        const idx = list.findIndex((d) => matchesFilter(d, filter));
        if (idx === -1) {
            if (options.upsert) {
                const base = {};
                for (const [k, v] of Object.entries(filter || {})) {
                    if (!k.startsWith("$") && (typeof v !== "object" || v === null)) {
                        setByPath(base, k, v);
                    }
                }
                const setPayload = update.$set || update;
                return this.create(collection, { ...base, ...setPayload });
            }
            return null;
        }
        const doc = list[idx];
        const applyFields = (obj) => {
            for (const [k, v] of Object.entries(obj || {})) {
                if (!k.startsWith("$")) setByPath(doc, k, clone(v));
            }
        };
        if (update.$set || update.$push || update.$inc) {
            if (update.$set) applyFields(update.$set);
            if (update.$inc) {
                for (const [k, delta] of Object.entries(update.$inc)) {
                    const current = Number(getByPath(doc, k) || 0);
                    setByPath(doc, k, current + Number(delta));
                }
            }
            if (update.$push) {
                for (const [k, val] of Object.entries(update.$push)) {
                    const arr = getByPath(doc, k);
                    const next = Array.isArray(arr) ? arr : [];
                    next.push(clone(val));
                    setByPath(doc, k, next);
                }
            }
        } else {
            applyFields(update);
        }
        doc.updatedAt = new Date().toISOString();
        this.persist();
        return clone(doc);
    }

    updateMany(collection, filter, update) {
        const list = this.getCollection(collection);
        let modified = 0;
        const now = new Date().toISOString();
        for (const doc of list) {
            if (!matchesFilter(doc, filter)) continue;
            const fields = update.$set || update;
            for (const [k, v] of Object.entries(fields || {})) {
                if (!k.startsWith("$")) setByPath(doc, k, clone(v));
            }
            doc.updatedAt = now;
            modified += 1;
        }
        if (modified > 0) this.persist();
        return { modifiedCount: modified };
    }

    deleteOne(collection, filter) {
        const list = this.getCollection(collection);
        const idx = list.findIndex((d) => matchesFilter(d, filter));
        if (idx === -1) return { deletedCount: 0 };
        list.splice(idx, 1);
        this.persist();
        return { deletedCount: 1 };
    }

    deleteMany(collection, filter) {
        const list = this.getCollection(collection);
        const before = list.length;
        const remaining = list.filter((d) => !matchesFilter(d, filter));
        this.collections.set(collection, remaining);
        const deleted = before - remaining.length;
        if (deleted > 0) this.persist();
        return { deletedCount: deleted };
    }
}
