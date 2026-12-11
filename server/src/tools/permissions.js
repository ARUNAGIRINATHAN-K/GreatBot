export const PERMISSION = {
    ALLOW: "ALLOW",
    APPROVAL_REQUIRED: "APPROVAL_REQUIRED",
    DENY: "DENY",
};

export const TOOL_CATEGORY_FLAGS = {
    web: "webSearch",
    browser: "browserAutomation",
    http: "apiRequests",
    files: "reportGeneration",
    images: "imageGeneration",
    memory: "memoryTools",
    integrations: "integrations",
};

export const DEFAULT_TOOL_POLICIES = {
    web_search: PERMISSION.ALLOW,
    web_research: PERMISSION.ALLOW,
    browser_navigate: PERMISSION.ALLOW,
    http_get: PERMISSION.ALLOW,
    http_mutate: PERMISSION.APPROVAL_REQUIRED,
    generate_report: PERMISSION.ALLOW,
    generate_image: PERMISSION.ALLOW,
    read_file: PERMISSION.ALLOW,
    delete_file: PERMISSION.APPROVAL_REQUIRED,
    memory_recall: PERMISSION.ALLOW,
    memory_save: PERMISSION.ALLOW,
    gmail_search: PERMISSION.ALLOW,
    gmail_send: PERMISSION.APPROVAL_REQUIRED,
    calendar_list: PERMISSION.ALLOW,
    calendar_create_event: PERMISSION.APPROVAL_REQUIRED,
    drive_search: PERMISSION.ALLOW,
    github_list_repos: PERMISSION.ALLOW,
    github_create_issue: PERMISSION.APPROVAL_REQUIRED,
};

export function resolveToolPermission({ tool, agent, user }) {
    if (!tool) {
        return { decision: PERMISSION.DENY, reason: "Unknown tool." };
    }

    const flag = TOOL_CATEGORY_FLAGS[tool.category];
    if (flag && agent?.enabledTools) {
        // Memory tools default to enabled unless explicitly turned off
        const enabled = flag === "memoryTools"
            ? agent.enabledTools[flag] !== false
            : Boolean(agent.enabledTools[flag]);
        if (!enabled) {
            return {
                decision: PERMISSION.DENY,
                reason: `Capability "${flag}" is disabled on agent "${agent.name || "Agent"}".`,
            };
        }
    }

    const agentOverride = agent?.permissions?.[tool.name];
    const userOverride = user?.preferences?.defaultToolPolicies?.[tool.name];
    const defaultPolicy = tool.defaultPermission || DEFAULT_TOOL_POLICIES[tool.name] || PERMISSION.APPROVAL_REQUIRED;

    const effective = agentOverride || userOverride || defaultPolicy;

    if (!Object.values(PERMISSION).includes(effective)) {
        return { decision: PERMISSION.DENY, reason: "Invalid permission configuration." };
    }

    if (effective === PERMISSION.DENY) {
        return { decision: PERMISSION.DENY, reason: `Tool "${tool.name}" is denied by policy.` };
    }

    if (effective === PERMISSION.APPROVAL_REQUIRED) {
        return {
            decision: PERMISSION.APPROVAL_REQUIRED,
            reason: `Tool "${tool.name}" requires explicit human approval before execution.`,
        };
    }

    return { decision: PERMISSION.ALLOW, reason: "Authorized by policy." };
}
