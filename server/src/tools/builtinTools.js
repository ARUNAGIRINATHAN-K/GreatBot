import { z } from "zod";
import { toolRegistry } from "./registry.js";
import { PERMISSION } from "./permissions.js";
import { safeFetch } from "./ssrfGuard.js";
import { executeWebSearch } from "./search/searchService.js";
import { canonicalizeUrlForDedup, validateResultUrl } from "./search/types.js";
import { wrapUntrustedContent } from "../ai/prompts.js";
import {
    deleteUserFile,
    generateAndSaveImage,
    readUserFileContent,
    saveGeneratedFile,
} from "../modules/files/fileService.js";
import { createStructuredReport } from "../modules/reports/reportService.js";
import { createOrDeduplicateMemory, retrieveRelevantMemories } from "../modules/memory/memoryService.js";
import { getDecryptedIntegrationCredentials } from "../modules/integrations/integrationService.js";
import { truncateText } from "../utils/files.js";

let customTestPageFetcher = null;

export function setTestPageFetcher(fetcher) {
    customTestPageFetcher = typeof fetcher === "function" ? fetcher : null;
}

function getPageFetcher() {
    return customTestPageFetcher || safeFetch;
}

function resolveGenuineReferences(requestedRefs = [], retrievedSources = []) {
    const verifiedByCanonical = new Map();
    for (const src of Array.isArray(retrievedSources) ? retrievedSources : []) {
        const url = validateResultUrl(src?.url);
        if (!url) continue;
        const canonical = canonicalizeUrlForDedup(url);
        if (canonical && !verifiedByCanonical.has(canonical)) {
            verifiedByCanonical.set(canonical, {
                title: src.title || src.source || url,
                url,
                source: src.source || "",
                provider: src.provider || "",
                publishedDate: src.publishedDate || null,
                retrievedAt: src.retrievedAt || null,
            });
        }
    }

    const parsedRequested = [];
    for (const ref of Array.isArray(requestedRefs) ? requestedRefs : []) {
        const rawUrl = typeof ref === "string" ? ref : ref?.url || "";
        const url = validateResultUrl(rawUrl);
        if (!url) continue;
        const canonical = canonicalizeUrlForDedup(url);
        if (!canonical) continue;
        const title = typeof ref === "string" ? url : ref?.title || url;
        parsedRequested.push({ canonical, title, url });
    }

    // When web sources were retrieved during this run, strictly accept only verified retrieved URLs
    // (rejecting any hallucinated/invented citations) and include retrieved sources if omitted.
    if (verifiedByCanonical.size > 0) {
        const chosen = new Map();
        for (const req of parsedRequested) {
            if (verifiedByCanonical.has(req.canonical)) {
                const verified = verifiedByCanonical.get(req.canonical);
                chosen.set(req.canonical, { ...verified, title: verified.title || req.title });
            }
        }
        for (const [canonical, verified] of verifiedByCanonical.entries()) {
            if (!chosen.has(canonical)) {
                chosen.set(canonical, verified);
            }
        }
        return Array.from(chosen.values());
    }

    // No web sources retrieved in context — keep only valid http/https URLs from requestedRefs
    const deduped = new Map();
    for (const req of parsedRequested) {
        if (!deduped.has(req.canonical)) {
            deduped.set(req.canonical, { title: req.title, url: req.url });
        }
    }
    return Array.from(deduped.values());
}

function stripHtml(html) {
    return String(html || "")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/\s+/g, " ")
        .trim();
}

function extractPublicLinks(html, baseUrl, maxLinks = 8) {
    const links = [];
    const seen = new Set();
    const regex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = regex.exec(String(html || ""))) !== null && links.length < maxLinks) {
        try {
            const resolved = new URL(match[1], baseUrl);
            if (!["http:", "https:"].includes(resolved.protocol)) continue;
            if (seen.has(resolved.href)) continue;
            seen.add(resolved.href);
            const text = stripHtml(match[2]).slice(0, 100);
            links.push({ url: resolved.href, text: text || resolved.hostname });
        } catch {
            // Skip malformed links
        }
    }
    return links;
}

export function registerBuiltinTools() {
    // 1. Modular Multi-Provider Web Search with Fallback
    toolRegistry.register({
        name: "web_search",
        category: "web",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 25_000,
        description: "Search the public web via configured search providers with automatic fallback and verified source normalization.",
        inputSchema: z.object({
            query: z.string().min(2).max(300),
            maxResults: z.number().int().min(1).max(10).optional().default(5),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                query: { type: "string", description: "Search query string" },
                maxResults: { type: "integer", description: "Maximum number of results (1-10)" },
            },
            required: ["query"],
        },
        async execute({ query, maxResults }, context) {
            const outcome = await executeWebSearch(query, {
                maxResults,
                signal: context?.signal,
                queryCache: context?.queryCache,
                onEvent: (event) => context?.recordExecutionEvent?.(event),
            });

            context?.recordSearchRun?.({
                tool: "web_search",
                query,
                ok: outcome.ok,
                provider: outcome.provider,
                providerName: outcome.providerName,
                fallbackUsed: outcome.fallbackUsed,
                providersTried: outcome.providersTried,
                attempts: outcome.attempts,
                resultCount: outcome.results.length,
                durationMs: outcome.durationMs,
                cached: outcome.cached,
                partialLimitations: outcome.partialLimitations || null,
                error: outcome.error?.message || null,
                timestamp: new Date().toISOString(),
            });

            if (outcome.partialLimitations) {
                context?.recordLimitation?.(outcome.partialLimitations);
            }

            if (!outcome.ok || outcome.results.length === 0) {
                throw outcome.error || new Error(`Web search returned 0 usable results for "${query}".`);
            }

            for (const r of outcome.results) {
                context?.recordSourceReference?.({
                    title: r.title,
                    url: r.url,
                    snippet: r.snippet,
                    source: r.source,
                    publishedDate: r.publishedDate,
                    retrievedAt: r.retrievedAt,
                    provider: r.provider,
                });
            }

            const formatted = outcome.results
                .map(
                    (r, i) =>
                        `${i + 1}. ${r.title}\n   URL: ${r.url}\n   Source: ${r.source}${
                            r.publishedDate ? ` | Published: ${r.publishedDate}` : ""
                        }\n   Snippet: ${r.snippet || "(no snippet)"}`
                )
                .join("\n\n");

            return {
                summary: `Found ${outcome.results.length} verified web result${outcome.results.length === 1 ? "" : "s"} via ${outcome.providerName || outcome.provider}${outcome.fallbackUsed ? " (fallback)" : ""} for "${query}"`,
                output: wrapUntrustedContent(`web_search:${outcome.provider}`, formatted),
                data: outcome.results,
                meta: {
                    provider: outcome.provider,
                    fallbackUsed: outcome.fallbackUsed,
                    providersTried: outcome.providersTried,
                },
            };
        },
    });

    // 2. Multi-Source Web Research & Page Extraction
    toolRegistry.register({
        name: "web_research",
        category: "web",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 35_000,
        description: "Search the web via configured providers and extract text from top public source URLs for multi-source synthesis and citations.",
        inputSchema: z.object({
            query: z.string().min(2).max(300),
            maxSources: z.number().int().min(1).max(4).optional().default(2),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                query: { type: "string", description: "Research topic or question" },
                maxSources: { type: "integer", description: "Number of source URLs to fetch (1-4)" },
            },
            required: ["query"],
        },
        async execute({ query, maxSources }, context) {
            const outcome = await executeWebSearch(query, {
                maxResults: Math.max(maxSources, 4),
                signal: context?.signal,
                queryCache: context?.queryCache,
                onEvent: (event) => context?.recordExecutionEvent?.(event),
            });

            context?.recordSearchRun?.({
                tool: "web_research",
                query,
                ok: outcome.ok,
                provider: outcome.provider,
                providerName: outcome.providerName,
                fallbackUsed: outcome.fallbackUsed,
                providersTried: outcome.providersTried,
                attempts: outcome.attempts,
                resultCount: outcome.results.length,
                durationMs: outcome.durationMs,
                cached: outcome.cached,
                partialLimitations: outcome.partialLimitations || null,
                error: outcome.error?.message || null,
                timestamp: new Date().toISOString(),
            });

            if (outcome.partialLimitations) {
                context?.recordLimitation?.(outcome.partialLimitations);
            }

            if (!outcome.ok || outcome.results.length === 0) {
                throw outcome.error || new Error(`Web research could not retrieve any usable search results for "${query}".`);
            }

            const fetcher = getPageFetcher();
            const inspected = [];
            const extractionFailures = [];

            for (const r of outcome.results.slice(0, maxSources)) {
                if (!r.url) continue;
                await context?.recordExecutionEvent?.({
                    type: "page_extraction_started",
                    url: r.url,
                    title: r.title,
                    provider: outcome.provider,
                    message: `Page extraction started: ${r.url}`,
                });

                try {
                    const page = await fetcher(r.url, { timeoutMs: 10_000, signal: context?.signal });
                    if (page.status >= 400) {
                        throw new Error(`HTTP ${page.status}`);
                    }
                    const titleMatch = String(page.text || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
                    const title = titleMatch ? stripHtml(titleMatch[1]) || r.title : r.title;
                    const excerpt = truncateText(stripHtml(page.text), 1500) || r.snippet;
                    const finalUrl = validateResultUrl(page.url) || r.url;

                    inspected.push({
                        title,
                        url: finalUrl,
                        excerpt,
                        snippet: r.snippet,
                        source: r.source,
                        publishedDate: r.publishedDate,
                        provider: outcome.provider,
                        status: page.status,
                        extracted: true,
                    });

                    context?.recordBrowserActivity?.({
                        action: `Extracted ${title}`,
                        url: finalUrl,
                        status: page.status,
                        timestamp: new Date().toISOString(),
                    });
                    context?.recordSourceReference?.({
                        title,
                        url: finalUrl,
                        snippet: r.snippet || excerpt.slice(0, 280),
                        source: r.source,
                        publishedDate: r.publishedDate,
                        provider: outcome.provider,
                        retrievedAt: r.retrievedAt || new Date().toISOString(),
                        extracted: true,
                    });

                    await context?.recordExecutionEvent?.({
                        type: "page_extraction_completed",
                        url: finalUrl,
                        title,
                        status: page.status,
                        chars: excerpt.length,
                        message: `Page extraction completed: ${title} (${excerpt.length} chars)`,
                    });
                } catch (extractErr) {
                    extractionFailures.push(`${r.url} (${extractErr.message})`);
                    await context?.recordExecutionEvent?.({
                        type: "page_extraction_completed",
                        url: r.url,
                        title: r.title,
                        status: 0,
                        error: extractErr.message,
                        message: `Page extraction failed for ${r.url} (${extractErr.message}); using verified search snippet.`,
                    });
                    if (r.snippet) {
                        inspected.push({
                            title: r.title,
                            url: r.url,
                            excerpt: r.snippet,
                            snippet: r.snippet,
                            source: r.source,
                            publishedDate: r.publishedDate,
                            provider: outcome.provider,
                            status: 0,
                            extracted: false,
                        });
                        context?.recordSourceReference?.({
                            title: r.title,
                            url: r.url,
                            snippet: r.snippet,
                            source: r.source,
                            publishedDate: r.publishedDate,
                            provider: outcome.provider,
                            retrievedAt: r.retrievedAt || new Date().toISOString(),
                            extracted: false,
                        });
                    }
                }
            }

            if (extractionFailures.length > 0) {
                context?.recordLimitation?.(
                    `Full page extraction failed for ${extractionFailures.length} source(s): ${extractionFailures.join(", ")}. Used verified search snippets where available.`
                );
            }

            if (inspected.length === 0) {
                throw new Error(
                    `Search found results via ${outcome.providerName || outcome.provider} for "${query}", but none could be extracted or verified.`
                );
            }

            const formatted = inspected
                .map(
                    (s, i) =>
                        `Source ${i + 1}: ${s.title}\nURL: ${s.url}\nProvider: ${s.provider}${
                            s.publishedDate ? `\nPublished: ${s.publishedDate}` : ""
                        }\nExtraction: ${s.extracted ? "Full page extracted" : "Search snippet only"}\nExcerpt: ${s.excerpt}`
                )
                .join("\n\n");

            return {
                summary: `Researched ${inspected.length} verified source${inspected.length === 1 ? "" : "s"} via ${outcome.providerName || outcome.provider} for "${query}"`,
                output: wrapUntrustedContent(`web_research:${outcome.provider}`, formatted),
                data: inspected,
            };
        },
    });

    // 3. Browser Navigate, Extraction & Safe Link Inspection (SSRF-protected)
    toolRegistry.register({
        name: "browser_navigate",
        category: "browser",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 22_000,
        description: "Open a public http/https webpage, extract its readable text and links safely with SSRF protection.",
        inputSchema: z.object({
            url: z.string().url(),
            extractLinks: z.boolean().optional().default(true),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                url: { type: "string", description: "Public http or https URL to inspect" },
                extractLinks: { type: "boolean", description: "Whether to extract public links found on the page" },
            },
            required: ["url"],
        },
        async execute({ url, extractLinks }, context) {
            const res = await safeFetch(url, { timeoutMs: 15_000 });
            const titleMatch = res.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
            const title = titleMatch ? stripHtml(titleMatch[1]) : res.url;
            const extracted = truncateText(stripHtml(res.text), 4000);
            const links = extractLinks ? extractPublicLinks(res.text, res.url, 8) : [];

            context?.recordBrowserActivity?.({
                action: `Visited ${title}`,
                url: res.url,
                status: res.status,
                linksFound: links.length,
                timestamp: new Date().toISOString(),
            });
            context?.recordSourceReference?.({
                title,
                url: res.url,
                provider: "browser",
                retrievedAt: new Date().toISOString(),
            });

            const linksSection = links.length
                ? `\n\nDiscovered Public Links:\n${links.map((l, i) => `${i + 1}. ${l.text} — ${l.url}`).join("\n")}`
                : "";

            return {
                summary: `Extracted text from ${res.url} (HTTP ${res.status}, ${links.length} links)`,
                output: wrapUntrustedContent(`webpage:${res.url}`, `Title: ${title}\nURL: ${res.url}\n\n${extracted}${linksSection}`),
                data: { title, url: res.url, status: res.status, links },
            };
        },
    });

    // 4. Approved HTTP GET
    toolRegistry.register({
        name: "http_get",
        category: "http",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 15_000,
        description: "Execute a read-only HTTP GET request to a public API endpoint.",
        inputSchema: z.object({
            url: z.string().url(),
            headers: z.record(z.string(), z.string()).optional(),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                url: { type: "string", description: "Target public URL" },
                headers: { type: "object", description: "Optional non-sensitive request headers" },
            },
            required: ["url"],
        },
        async execute({ url, headers }) {
            const res = await safeFetch(url, { method: "GET", headers, timeoutMs: 12_000 });
            return {
                summary: `GET ${res.url} -> HTTP ${res.status}`,
                output: wrapUntrustedContent(`http_get:${res.url}`, truncateText(res.text, 4000)),
            };
        },
    });

    // 5. Outbound HTTP Mutation (APPROVAL_REQUIRED by default)
    toolRegistry.register({
        name: "http_mutate",
        category: "http",
        defaultPermission: PERMISSION.APPROVAL_REQUIRED,
        timeoutMs: 15_000,
        description: "Execute an outbound HTTP POST, PUT, or PATCH request to a public API. Requires human approval by default.",
        inputSchema: z.object({
            method: z.enum(["POST", "PUT", "PATCH"]),
            url: z.string().url(),
            body: z.union([z.string(), z.record(z.string(), z.any())]).optional(),
            headers: z.record(z.string(), z.string()).optional(),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                method: { type: "string", enum: ["POST", "PUT", "PATCH"], description: "HTTP method" },
                url: { type: "string", description: "Target public URL" },
                body: { type: "string", description: "JSON string or text request body" },
            },
            required: ["method", "url"],
        },
        async execute({ method, url, body, headers }) {
            const serialized = typeof body === "string" ? body : JSON.stringify(body || {});
            const res = await safeFetch(url, {
                method,
                headers: { "Content-Type": "application/json", ...(headers || {}) },
                body: serialized,
                timeoutMs: 12_000,
            });
            return {
                summary: `${method} ${res.url} -> HTTP ${res.status}`,
                output: wrapUntrustedContent(`http_mutate:${res.url}`, truncateText(res.text, 3000)),
            };
        },
    });

    // 6. Structured Report & Deliverable Generator (md, pdf, docx, csv, json, html, txt)
    toolRegistry.register({
        name: "generate_report",
        category: "files",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 15_000,
        description: "Generate and persist a structured downloadable report or file (md, pdf, docx, csv, json, html, txt).",
        inputSchema: z.object({
            filename: z.string().min(1).max(160).optional(),
            title: z.string().min(1).max(200).optional(),
            format: z.string().max(12).optional().default("md"),
            content: z.string().max(250_000).optional().default(""),
            executiveSummary: z.string().max(10_000).optional().default(""),
            sections: z.array(z.object({ heading: z.string(), content: z.string() })).optional().default([]),
            tables: z.array(z.object({ title: z.string().optional(), headers: z.array(z.string()), rows: z.array(z.array(z.any())) })).optional().default([]),
            findings: z.array(z.string()).optional().default([]),
            references: z.array(z.union([z.string(), z.object({ title: z.string().optional(), url: z.string().optional() })])).optional().default([]),
            conclusions: z.string().max(10_000).optional().default(""),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                title: { type: "string", description: "Report title" },
                filename: { type: "string", description: "Output filename e.g. research_report.pdf" },
                format: { type: "string", enum: ["md", "pdf", "docx", "csv", "json", "html", "txt"], description: "Output format" },
                executiveSummary: { type: "string", description: "Executive summary paragraph" },
                content: { type: "string", description: "Full report body content (if not passing sections)" },
                findings: { type: "array", items: { type: "string" }, description: "Key findings list" },
                conclusions: { type: "string", description: "Conclusions summary" },
            },
        },
        async execute(args, context) {
            const fmt = String(args.format || "md").replace(/^\.+/, "").toLowerCase();
            const isStructuredFormat = ["md", "pdf", "docx", "csv", "json", "html"].includes(fmt);
            const verifiedReferences = resolveGenuineReferences(args.references, context?.sourceReferences || []);

            if (isStructuredFormat && (args.title || args.executiveSummary || args.sections?.length || ["pdf", "docx", "html"].includes(fmt))) {
                const reportTitle = args.title || (args.filename ? args.filename.replace(/\.[^.]+$/, "") : "Generated Report");
                const { report, file } = await createStructuredReport({
                    userId: context.userId,
                    taskId: context.taskId || null,
                    agentId: context.agentId || null,
                    conversationId: context.conversationId || null,
                    title: reportTitle,
                    format: fmt,
                    executiveSummary: args.executiveSummary,
                    sections: args.sections,
                    tables: args.tables,
                    findings: args.findings,
                    references: verifiedReferences,
                    conclusions: args.conclusions,
                    rawContent: args.content,
                    generationMetadata: {
                        agentName: context.agentName || "",
                        source: "agent_tool",
                        verifiedCitationsCount: verifiedReferences.length,
                    },
                });
                const fileRef = {
                    fileId: String(file._id),
                    reportId: String(report._id),
                    name: file.originalName,
                    format: file.format,
                    size: file.size,
                    downloadUrl: `/api/v1/files/${file._id}/download`,
                };
                context?.recordGeneratedFile?.(fileRef);
                await context?.recordExecutionEvent?.({
                    type: "report_generated",
                    reportId: String(report._id),
                    fileId: String(file._id),
                    format: file.format,
                    title: report.title,
                    citationsCount: verifiedReferences.length,
                    message: `Report generated: "${report.title}" (${file.format.toUpperCase()}, ${verifiedReferences.length} verified citation${verifiedReferences.length === 1 ? "" : "s"})`,
                });
                return {
                    summary: `Generated ${file.format.toUpperCase()} report "${report.title}" (${file.size} bytes, ${verifiedReferences.length} verified source${verifiedReferences.length === 1 ? "" : "s"})`,
                    output: `Report saved: ${file.originalName} (Report ID: ${report._id}, File ID: ${file._id}, Verified Citations: ${verifiedReferences.length})`,
                    file: fileRef,
                };
            }

            const saved = await saveGeneratedFile({
                userId: context.userId,
                taskId: context.taskId || null,
                agentId: context.agentId || null,
                conversationId: context.conversationId || null,
                filename: args.filename || `${args.title || "report"}.${fmt || "md"}`,
                format: fmt || "md",
                content: args.content || args.executiveSummary || "Generated document.",
                category: "report",
            });
            const fileRef = {
                fileId: String(saved._id),
                name: saved.originalName,
                format: saved.format,
                size: saved.size,
                downloadUrl: `/api/v1/files/${saved._id}/download`,
            };
            context?.recordGeneratedFile?.(fileRef);
            await context?.recordExecutionEvent?.({
                type: "report_generated",
                fileId: String(saved._id),
                format: saved.format,
                title: saved.originalName,
                citationsCount: verifiedReferences.length,
                message: `Report generated: ${saved.originalName} (${saved.format.toUpperCase()})`,
            });
            return {
                summary: `Generated file ${saved.originalName} (${saved.size} bytes)`,
                output: `File saved successfully: ${saved.originalName} (ID: ${saved._id})`,
                file: fileRef,
            };
        },
    });

    // 7. Dedicated AI Image Generation Tool (strictly uses imageRouter, never text models)
    toolRegistry.register({
        name: "generate_image",
        category: "images",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 45_000,
        description: "Generate an image asset using a dedicated image generation provider (OpenAI Images, Gemini Images, or Stability AI).",
        inputSchema: z.object({
            prompt: z.string().min(3).max(2000),
            provider: z.enum(["auto", "openai_images", "gemini_images", "stability"]).optional().default("auto"),
            model: z.string().max(100).optional().default(""),
            size: z.string().max(30).optional().default("1024x1024"),
            filename: z.string().max(120).optional().default(""),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                prompt: { type: "string", description: "Detailed visual prompt for image generation" },
                provider: { type: "string", enum: ["auto", "openai_images", "gemini_images", "stability"] },
                size: { type: "string", description: "Target dimensions e.g. 1024x1024" },
            },
            required: ["prompt"],
        },
        async execute({ prompt, provider, model, size, filename }, context) {
            const saved = await generateAndSaveImage({
                userId: context.userId,
                agentId: context.agentId || null,
                taskId: context.taskId || null,
                conversationId: context.conversationId || null,
                prompt,
                provider,
                model,
                size,
                filename,
            });
            const fileRef = {
                fileId: String(saved._id),
                name: saved.originalName,
                format: saved.format,
                size: saved.size,
                category: "image",
                downloadUrl: `/api/v1/files/${saved._id}/download`,
                previewUrl: `/api/v1/files/${saved._id}/preview`,
            };
            context?.recordGeneratedFile?.(fileRef);
            return {
                summary: `Generated image ${saved.originalName} via ${saved.provider}/${saved.model}`,
                output: `Image generated and saved: ${saved.originalName} (ID: ${saved._id})`,
                file: fileRef,
            };
        },
    });

    // 8. Read User File
    toolRegistry.register({
        name: "read_file",
        category: "files",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 10_000,
        description: "Read the contents of a previously uploaded or generated file owned by the user.",
        inputSchema: z.object({
            fileId: z.string().min(6),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                fileId: { type: "string", description: "ID of the user's file to read" },
            },
            required: ["fileId"],
        },
        async execute({ fileId }, context) {
            const found = await readUserFileContent(context.userId, fileId);
            if (!found) throw new Error("File not found or access denied.");
            return {
                summary: `Read file ${found.record.originalName}`,
                output: wrapUntrustedContent(`file:${found.record.originalName}`, truncateText(found.content, 4000)),
            };
        },
    });

    // 9. Delete User File (APPROVAL_REQUIRED by default)
    toolRegistry.register({
        name: "delete_file",
        category: "files",
        defaultPermission: PERMISSION.APPROVAL_REQUIRED,
        timeoutMs: 10_000,
        description: "Permanently delete a user file. Requires human approval by default.",
        inputSchema: z.object({
            fileId: z.string().min(6),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                fileId: { type: "string", description: "ID of the file to delete" },
            },
            required: ["fileId"],
        },
        async execute({ fileId }, context) {
            const deleted = await deleteUserFile(context.userId, fileId);
            if (!deleted) throw new Error("File not found.");
            return { summary: `Deleted file ${fileId}`, output: `File ${fileId} permanently deleted.` };
        },
    });

    // 10. Memory Recall
    toolRegistry.register({
        name: "memory_recall",
        category: "memory",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 10_000,
        description: "Search long-term user memories for relevant facts, preferences, or past task outcomes.",
        inputSchema: z.object({
            query: z.string().min(1).max(300),
            category: z.enum(["all", "working", "episodic", "semantic", "procedural"]).optional().default("all"),
            limit: z.number().int().min(1).max(15).optional().default(5),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                query: { type: "string", description: "Search query for long-term memory" },
                category: { type: "string", enum: ["all", "working", "episodic", "semantic", "procedural"] },
                limit: { type: "integer", description: "Maximum number of memories to return" },
            },
            required: ["query"],
        },
        async execute({ query, category, limit }, context) {
            const memories = await retrieveRelevantMemories({
                userId: context.userId,
                agentId: context.agentId,
                query,
                category,
                limit,
            });
            const formatted = memories.length
                ? memories.map((m, i) => `${i + 1}. [${m.category}] ${m.content}`).join("\n")
                : "No matching long-term memories found.";
            return { summary: `Recalled ${memories.length} memories for "${query}"`, output: formatted };
        },
    });

    // 11. Memory Save
    toolRegistry.register({
        name: "memory_save",
        category: "memory",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 10_000,
        description: "Save an important long-term fact, preference, or reusable workflow to persistent memory.",
        inputSchema: z.object({
            category: z.enum(["episodic", "semantic", "procedural"]).default("semantic"),
            content: z.string().min(5).max(1000),
            importance: z.number().min(0).max(1).optional().default(0.75),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                category: { type: "string", enum: ["episodic", "semantic", "procedural"] },
                content: { type: "string", description: "Concise fact or preference to remember" },
                importance: { type: "number", description: "Importance score between 0 and 1" },
            },
            required: ["content"],
        },
        async execute({ category, content, importance }, context) {
            const saved = await createOrDeduplicateMemory({
                userId: context.userId,
                agentId: context.agentId,
                category,
                content,
                importance,
                source: "agent_tool",
                sourceId: context.taskId || context.conversationId || null,
            });
            return { summary: `Saved ${category} memory`, output: `Memory saved (ID: ${saved._id}): ${saved.content}` };
        },
    });

    // 12. Integration Tools (Gmail, GitHub)
    toolRegistry.register({
        name: "gmail_search",
        category: "integrations",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 15_000,
        description: "Search connected Gmail inbox messages.",
        inputSchema: z.object({ query: z.string().min(1).max(200) }),
        jsonSchema: {
            type: "object",
            properties: { query: { type: "string", description: "Gmail search query" } },
            required: ["query"],
        },
        async execute({ query }, context) {
            const creds = await getDecryptedIntegrationCredentials(context.userId, "gmail");
            if (!creds?.accessToken) {
                throw new Error("Gmail integration is not connected. Connect Gmail on the Integrations page first.");
            }
            const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=5`, {
                headers: { Authorization: `Bearer ${creds.accessToken}` },
                signal: AbortSignal.timeout(12_000),
            });
            const data = await res.json();
            return {
                summary: `Searched Gmail for "${query}"`,
                output: wrapUntrustedContent("gmail_search", JSON.stringify(data.messages || [])),
            };
        },
    });

    toolRegistry.register({
        name: "gmail_send",
        category: "integrations",
        defaultPermission: PERMISSION.APPROVAL_REQUIRED,
        timeoutMs: 15_000,
        description: "Send an email via connected Gmail account. Always requires human approval by default.",
        inputSchema: z.object({
            to: z.string().email(),
            subject: z.string().min(1).max(200),
            body: z.string().min(1).max(10_000),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                to: { type: "string", description: "Recipient email address" },
                subject: { type: "string", description: "Email subject" },
                body: { type: "string", description: "Plain text email body" },
            },
            required: ["to", "subject", "body"],
        },
        async execute({ to, subject, body }, context) {
            const creds = await getDecryptedIntegrationCredentials(context.userId, "gmail");
            if (!creds?.accessToken) {
                throw new Error("Gmail integration is not connected. Connect Gmail on the Integrations page first.");
            }
            const rawMime = Buffer.from(`To: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`).toString("base64url");
            const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
                method: "POST",
                headers: { Authorization: `Bearer ${creds.accessToken}`, "Content-Type": "application/json" },
                body: JSON.stringify({ raw: rawMime }),
                signal: AbortSignal.timeout(12_000),
            });
            if (!res.ok) throw new Error(`Gmail send failed (${res.status})`);
            return { summary: `Sent email to ${to}`, output: `Email sent to ${to} with subject "${subject}".` };
        },
    });

    toolRegistry.register({
        name: "github_list_repos",
        category: "integrations",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 15_000,
        description: "List repositories from the user's connected GitHub account.",
        inputSchema: z.object({ limit: z.number().int().min(1).max(20).optional().default(10) }),
        jsonSchema: {
            type: "object",
            properties: { limit: { type: "integer", description: "Number of repositories to fetch" } },
        },
        async execute({ limit }, context) {
            const creds = await getDecryptedIntegrationCredentials(context.userId, "github");
            if (!creds?.accessToken) {
                throw new Error("GitHub integration is not connected. Connect GitHub on the Integrations page first.");
            }
            const res = await fetch(`https://api.github.com/user/repos?per_page=${limit}&sort=updated`, {
                headers: { Authorization: `Bearer ${creds.accessToken}`, Accept: "application/vnd.github+json" },
                signal: AbortSignal.timeout(12_000),
            });
            const data = await res.json();
            const reposList = Array.isArray(data) ? data.map((r) => `${r.full_name} (${r.private ? "private" : "public"})`) : [];
            return { summary: `Fetched ${reposList.length} GitHub repositories`, output: wrapUntrustedContent("github", reposList.join("\n")) };
        },
    });

    toolRegistry.register({
        name: "github_create_issue",
        category: "integrations",
        defaultPermission: PERMISSION.APPROVAL_REQUIRED,
        timeoutMs: 15_000,
        description: "Create a GitHub issue in a repository. Requires human approval by default.",
        inputSchema: z.object({
            owner: z.string().min(1),
            repo: z.string().min(1),
            title: z.string().min(1).max(200),
            body: z.string().max(10_000).optional().default(""),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                owner: { type: "string" },
                repo: { type: "string" },
                title: { type: "string" },
                body: { type: "string" },
            },
            required: ["owner", "repo", "title"],
        },
        async execute({ owner, repo, title, body }, context) {
            const creds = await getDecryptedIntegrationCredentials(context.userId, "github");
            if (!creds?.accessToken) {
                throw new Error("GitHub integration is not connected.");
            }
            const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${creds.accessToken}`,
                    Accept: "application/vnd.github+json",
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ title, body }),
                signal: AbortSignal.timeout(12_000),
            });
            if (!res.ok) throw new Error(`GitHub create issue failed (${res.status})`);
            const issue = await res.json();
            return { summary: `Created GitHub issue #${issue.number}`, output: `Created issue #${issue.number}: ${issue.html_url}` };
        },
    });
}

registerBuiltinTools();
