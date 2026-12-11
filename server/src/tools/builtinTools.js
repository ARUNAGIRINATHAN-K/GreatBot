import { z } from "zod";
import { toolRegistry } from "./registry.js";
import { PERMISSION } from "./permissions.js";
import { safeFetch } from "./ssrfGuard.js";
import { wrapUntrustedContent } from "../ai/prompts.js";
import { saveGeneratedFile, readUserFileContent, deleteUserFile } from "../modules/files/fileService.js";
import { createOrDeduplicateMemory, retrieveRelevantMemories } from "../modules/memory/memoryService.js";
import { getDecryptedIntegrationCredentials } from "../modules/integrations/integrationService.js";
import { truncateText } from "../utils/files.js";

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

export function registerBuiltinTools() {
    // 1. Web Search (DuckDuckGo HTML / instant answer via SSRF-safe fetch)
    toolRegistry.register({
        name: "web_search",
        category: "web",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 15_000,
        description: "Search the public web for up-to-date information and source URLs.",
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
        async execute({ query, maxResults }) {
            const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
            const res = await safeFetch(url, { timeoutMs: 12_000 });
            let parsed = {};
            try {
                parsed = JSON.parse(res.text);
            } catch {
                parsed = {};
            }

            const results = [];
            if (parsed.AbstractText) {
                results.push({
                    title: parsed.Heading || query,
                    url: parsed.AbstractURL || "",
                    snippet: parsed.AbstractText,
                });
            }
            for (const topic of parsed.RelatedTopics || []) {
                if (results.length >= maxResults) break;
                if (topic.Text && topic.FirstURL) {
                    results.push({ title: topic.Text.slice(0, 80), url: topic.FirstURL, snippet: topic.Text });
                } else if (Array.isArray(topic.Topics)) {
                    for (const sub of topic.Topics) {
                        if (results.length >= maxResults) break;
                        if (sub.Text && sub.FirstURL) {
                            results.push({ title: sub.Text.slice(0, 80), url: sub.FirstURL, snippet: sub.Text });
                        }
                    }
                }
            }

            const summary = results.length
                ? results.map((r, i) => `${i + 1}. ${r.title} (${r.url})\n   ${r.snippet}`).join("\n")
                : `No instant search snippets returned for "${query}".`;

            return {
                summary: `Found ${results.length} web results for "${query}"`,
                output: wrapUntrustedContent("web_search", summary),
                data: results,
            };
        },
    });

    // 2. Browser Navigate & Text Extraction (SSRF-protected)
    toolRegistry.register({
        name: "browser_navigate",
        category: "browser",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 20_000,
        description: "Open a public http/https webpage and extract its readable text content.",
        inputSchema: z.object({
            url: z.string().url(),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                url: { type: "string", description: "Public http or https URL to inspect" },
            },
            required: ["url"],
        },
        async execute({ url }, context) {
            const res = await safeFetch(url, { timeoutMs: 15_000 });
            const titleMatch = res.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
            const title = titleMatch ? stripHtml(titleMatch[1]) : res.url;
            const extracted = truncateText(stripHtml(res.text), 4000);

            context?.recordBrowserActivity?.({
                action: `Visited ${title}`,
                url: res.url,
                status: res.status,
                timestamp: new Date().toISOString(),
            });

            return {
                summary: `Extracted text from ${res.url} (HTTP ${res.status})`,
                output: wrapUntrustedContent(`webpage:${res.url}`, `Title: ${title}\n\n${extracted}`),
            };
        },
    });

    // 3. Approved HTTP GET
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

    // 4. Outbound HTTP Mutation (APPROVAL_REQUIRED by default)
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

    // 5. Generate Report / File
    toolRegistry.register({
        name: "generate_report",
        category: "files",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 10_000,
        description: "Generate and persist a downloadable deliverable file (md, txt, csv, json, ts, js).",
        inputSchema: z.object({
            filename: z.string().min(1).max(120),
            format: z.string().max(12).optional().default("md"),
            content: z.string().min(1).max(250_000),
        }),
        jsonSchema: {
            type: "object",
            properties: {
                filename: { type: "string", description: "Output filename e.g. research_report.md" },
                format: { type: "string", description: "File extension/format e.g. md, csv, json, txt" },
                content: { type: "string", description: "Full text content of the file" },
            },
            required: ["filename", "content"],
        },
        async execute({ filename, format, content }, context) {
            const saved = await saveGeneratedFile({
                userId: context.userId,
                taskId: context.taskId || null,
                agentId: context.agentId || null,
                conversationId: context.conversationId || null,
                filename,
                format,
                content,
            });
            const fileRef = {
                fileId: String(saved._id),
                name: saved.originalName,
                format: saved.format,
                size: saved.size,
                downloadUrl: `/api/v1/files/${saved._id}/download`,
            };
            context?.recordGeneratedFile?.(fileRef);
            return {
                summary: `Generated file ${saved.originalName} (${saved.size} bytes)`,
                output: `File saved successfully: ${saved.originalName} (ID: ${saved._id})`,
                file: fileRef,
            };
        },
    });

    // 6. Read User File
    toolRegistry.register({
        name: "read_file",
        category: "files",
        defaultPermission: PERMISSION.ALLOW,
        timeoutMs: 10_000,
        description: "Read the contents of a previously generated file owned by the user.",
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

    // 7. Delete User File (APPROVAL_REQUIRED by default)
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

    // 8. Memory Recall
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

    // 9. Memory Save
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

    // 10. Integration Tools (Gmail, Calendar, Drive, GitHub)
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
