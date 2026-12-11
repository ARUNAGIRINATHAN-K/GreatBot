import { resolveToolPermission } from "./permissions.js";

class ToolRegistry {
    constructor() {
        this.tools = new Map();
    }

    register(toolDef) {
        if (!toolDef?.name || typeof toolDef.execute !== "function") {
            throw new Error("Invalid tool definition: name and execute() are required.");
        }
        this.tools.set(toolDef.name, toolDef);
    }

    get(name) {
        return this.tools.get(name) || null;
    }

    listAll() {
        return Array.from(this.tools.values());
    }

    getToolsForAgent({ agent, user }) {
        return this.listAll().filter((tool) => {
            const { decision } = resolveToolPermission({ tool, agent, user });
            return decision !== "DENY";
        });
    }

    toModelDeclarations(tools) {
        return tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.jsonSchema,
        }));
    }

    async executeTool({ name, args, context }) {
        const tool = this.get(name);
        if (!tool) {
            throw new Error(`Unknown tool "${name}".`);
        }

        const parsed = tool.inputSchema.safeParse(args || {});
        if (!parsed.success) {
            const msg = parsed.error.issues?.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
            throw new Error(`Invalid arguments for "${name}": ${msg || "schema mismatch"}`);
        }

        const timeoutMs = tool.timeoutMs || 25_000;
        const timeoutPromise = new Promise((_, reject) => {
            const timer = setTimeout(() => reject(new Error(`Tool "${name}" timed out after ${timeoutMs}ms`)), timeoutMs);
            timer.unref?.();
        });

        return Promise.race([tool.execute(parsed.data, context), timeoutPromise]);
    }
}

export const toolRegistry = new ToolRegistry();
