import { repos } from "../../db/repositories.js";
import { sha256 } from "../../utils/crypto.js";
import { generateEmbedding } from "../../ai/modelRouter.js";

const STOPWORDS = new Set([
    "the", "and", "for", "that", "this", "with", "from", "have", "your", "about",
    "into", "been", "were", "will", "would", "could", "should", "what", "when",
    "where", "which", "there", "their", "then", "than", "also", "just", "only",
    "please", "need", "want", "make", "like", "some", "more", "very",
]);

export function tokenize(text) {
    return String(text || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s_-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

export function cosineSimilarity(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
        return 0;
    }
    let dot = 0;
    let magA = 0;
    let magB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        magA += a[i] * a[i];
        magB += b[i] * b[i];
    }
    if (magA === 0 || magB === 0) return 0;
    return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

export function lexicalSimilarity(queryText, candidateText) {
    const qTokens = new Set(tokenize(queryText));
    const cTokens = new Set(tokenize(candidateText));
    if (qTokens.size === 0 || cTokens.size === 0) return 0;
    let overlap = 0;
    for (const t of qTokens) {
        if (cTokens.has(t)) overlap += 1;
    }
    return overlap / Math.sqrt(qTokens.size * cTokens.size);
}

export function recencyScore(isoDate) {
    const ts = Date.parse(isoDate || "");
    if (Number.isNaN(ts)) return 0.5;
    const ageDays = Math.max(0, (Date.now() - ts) / (1000 * 60 * 60 * 24));
    return 1 / (1 + ageDays / 14);
}

export function rankMemories(memories, { query = "", queryEmbedding = null, limit = 8 } = {}) {
    const scored = memories.map((m) => {
        const semantic = queryEmbedding && m.embedding?.length ? Math.max(0, cosineSimilarity(queryEmbedding, m.embedding)) : 0;
        const lexical = query ? lexicalSimilarity(query, `${m.content} ${(m.relatedEntities || []).join(" ")}`) : 0.3;
        const relevance = queryEmbedding && m.embedding?.length ? semantic * 0.65 + lexical * 0.35 : lexical;
        const recency = recencyScore(m.updatedAt || m.createdAt);
        const importance = typeof m.importance === "number" ? m.importance : 0.6;
        const score = relevance * 0.55 + importance * 0.25 + recency * 0.2;
        return { memory: m, score, relevance };
    });

    return scored
        .filter((s) => !query || s.relevance > 0.05 || s.memory.importance >= 0.75)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((s) => ({ ...s.memory, relevanceScore: Number(s.score.toFixed(3)) }));
}

export function extractMemoryCandidates(text, { source = "conversation" } = {}) {
    const raw = String(text || "").trim();
    if (raw.length < 18) return [];

    const candidates = [];
    const patterns = [
        {
            regex: /\b(?:my name is|i am|i work at|i live in|my role is|my company is|my team is)\b[^.!?\n]{3,160}/gi,
            category: "semantic",
            importance: 0.85,
            confidence: 0.88,
        },
        {
            regex: /\b(?:i prefer|always use|never use|please format|my preferred|i like my)\b[^.!?\n]{3,180}/gi,
            category: "procedural",
            importance: 0.8,
            confidence: 0.85,
        },
        {
            regex: /\b(?:remember that|note that|keep in mind|important:|goal:|project:)\b[^.!?\n]{3,200}/gi,
            category: "semantic",
            importance: 0.82,
            confidence: 0.85,
        },
    ];

    for (const p of patterns) {
        const matches = raw.match(p.regex) || [];
        for (const match of matches) {
            const cleaned = match.trim().replace(/\s+/g, " ");
            if (cleaned.length >= 12) {
                candidates.push({
                    category: p.category,
                    content: cleaned,
                    importance: p.importance,
                    confidence: p.confidence,
                    source,
                    relatedEntities: tokenize(cleaned).slice(0, 6),
                });
            }
        }
    }

    return candidates.slice(0, 5);
}

export function normalizeMemoryHash(content) {
    return sha256(String(content || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
}

export async function createOrDeduplicateMemory({
    userId,
    agentId = null,
    category = "semantic",
    content,
    importance = 0.65,
    confidence = 0.85,
    source = "manual",
    sourceId = null,
    relatedEntities = [],
}) {
    const trimmed = String(content || "").trim();
    if (!trimmed) throw new Error("Memory content cannot be empty.");

    const normalizedHash = normalizeMemoryHash(trimmed);
    const existing = await repos.memories.findOne({
        userId: String(userId),
        normalizedHash,
    });

    if (existing) {
        return repos.memories.updateOne(
            { _id: existing._id, userId: String(userId) },
            {
                $set: {
                    importance: Math.max(existing.importance || 0, importance),
                    confidence: Math.max(existing.confidence || 0, confidence),
                    lastAccessedAt: new Date().toISOString(),
                },
            }
        );
    }

    const embedding = (await generateEmbedding(trimmed)) || [];
    const entities = relatedEntities.length ? relatedEntities : tokenize(trimmed).slice(0, 6);

    return repos.memories.create({
        userId: String(userId),
        agentId: agentId ? String(agentId) : null,
        category,
        content: trimmed,
        normalizedHash,
        embedding,
        importance: Math.min(1, Math.max(0, Number(importance) || 0.6)),
        confidence: Math.min(1, Math.max(0, Number(confidence) || 0.8)),
        source,
        sourceId: sourceId ? String(sourceId) : null,
        relatedEntities: entities,
        lastAccessedAt: new Date().toISOString(),
    });
}

export async function retrieveRelevantMemories({ userId, agentId = null, query = "", category = null, limit = 8 }) {
    const filter = { userId: String(userId) };
    if (category && category !== "all") filter.category = category;

    const all = await repos.memories.find(filter, { sort: { updatedAt: -1 }, limit: 200 });
    const scoped = agentId
        ? all.filter((m) => !m.agentId || String(m.agentId) === String(agentId))
        : all;

    const queryEmbedding = query ? await generateEmbedding(query) : null;
    return rankMemories(scoped, { query, queryEmbedding, limit });
}

export async function extractAndStoreMemories({ userId, agentId = null, text, source = "conversation", sourceId = null, minImportance = 0.4 }) {
    const candidates = extractMemoryCandidates(text, { source });
    const stored = [];
    for (const c of candidates) {
        if (c.importance < minImportance) continue;
        const item = await createOrDeduplicateMemory({
            userId,
            agentId,
            ...c,
            sourceId,
        });
        stored.push(item);
    }
    return stored;
}
