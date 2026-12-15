import mongoose from "mongoose";

const { Schema } = mongoose;

export const TASK_STATES = [
    "idle",
    "planning",
    "queued",
    "running",
    "waiting_approval",
    "waiting_input",
    "sleeping",
    "completed",
    "blocked",
    "failed",
    "paused",
    "cancelled",
];

export const MEMORY_CATEGORIES = ["working", "episodic", "semantic", "procedural"];
export const PERMISSION_LEVELS = ["ALLOW", "APPROVAL_REQUIRED", "DENY"];

const userSchema = new Schema(
    {
        name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
        email: { type: String, required: true, unique: true, lowercase: true, trim: true },
        passwordHash: { type: String, required: true },
        status: { type: String, enum: ["active", "suspended"], default: "active" },
        preferences: {
            defaultProvider: { type: String, default: "auto" },
            defaultModel: { type: String, default: "gemini-4-hydrogen" },
            defaultImageProvider: { type: String, default: "auto" },
            defaultImageModel: { type: String, default: "gpt-image-1" },
            timezone: { type: String, default: "UTC" },
            autoExtractMemory: { type: Boolean, default: true },
            minMemoryImportance: { type: Number, default: 0.4, min: 0, max: 1 },
            notifyOnCompletion: { type: Boolean, default: true },
            notifyOnApproval: { type: Boolean, default: true },
            notifyOnFailure: { type: Boolean, default: true },
            defaultToolPolicies: { type: Schema.Types.Mixed, default: {} },
        },
        authMeta: {
            lastLoginAt: { type: Date },
            tokenVersion: { type: Number, default: 0 },
        },
    },
    { timestamps: true }
);

const agentSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        name: { type: String, required: true, trim: true, maxlength: 120 },
        description: { type: String, default: "", maxlength: 1000 },
        avatar: { type: String, default: "/character_1.png" },
        instructions: { type: String, default: "", maxlength: 8000 },
        templateId: { type: String, default: "" },
        modelConfig: {
            provider: { type: String, default: "auto" },
            model: { type: String, default: "gemini-4-hydrogen" },
            imageProvider: { type: String, default: "auto" },
            imageModel: { type: String, default: "gpt-image-1" },
            maxSteps: { type: Number, default: 10, min: 1, max: 20 },
        },
        enabledTools: {
            webSearch: { type: Boolean, default: true },
            browserAutomation: { type: Boolean, default: false },
            apiRequests: { type: Boolean, default: false },
            reportGeneration: { type: Boolean, default: true },
            imageGeneration: { type: Boolean, default: false },
            memoryTools: { type: Boolean, default: true },
            integrations: { type: Boolean, default: false },
        },
        permissions: { type: Schema.Types.Mixed, default: {} },
        memoryConfig: {
            enabled: { type: Boolean, default: true },
            autoExtract: { type: Boolean, default: true },
            maxContextMemories: { type: Number, default: 8, min: 0, max: 25 },
        },
        status: { type: String, enum: ["active", "paused"], default: "active" },
        deletedAt: { type: Date, default: null },
    },
    { timestamps: true }
);
agentSchema.index({ userId: 1, createdAt: -1 });
agentSchema.index({ userId: 1, status: 1 });

const conversationSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        agentId: { type: String, required: true, index: true },
        title: { type: String, default: "New Conversation", maxlength: 200 },
        metadata: { type: Schema.Types.Mixed, default: {} },
    },
    { timestamps: true }
);
conversationSchema.index({ userId: 1, agentId: 1, updatedAt: -1 });

const messageSchema = new Schema(
    {
        conversationId: { type: String, required: true, index: true },
        userId: { type: String, required: true, index: true },
        agentId: { type: String, required: true },
        role: { type: String, enum: ["user", "assistant", "system", "tool"], required: true },
        content: { type: String, default: "" },
        attachments: { type: [Schema.Types.Mixed], default: [] },
        toolCalls: { type: [Schema.Types.Mixed], default: [] },
        toolResults: { type: [Schema.Types.Mixed], default: [] },
        generatedFiles: { type: [Schema.Types.Mixed], default: [] },
        createdTaskId: { type: String, default: null },
        approvalId: { type: String, default: null },
        memoryRefs: { type: [String], default: [] },
        tokenUsage: {
            inputTokens: { type: Number, default: 0 },
            outputTokens: { type: Number, default: 0 },
            totalTokens: { type: Number, default: 0 },
        },
    },
    { timestamps: true }
);
messageSchema.index({ conversationId: 1, createdAt: 1 });

const taskSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        agentId: { type: String, required: true, index: true },
        parentTaskId: { type: String, default: null, index: true },
        dependsOn: { type: [String], default: [] },
        subtaskIds: { type: [String], default: [] },
        orchestrationMode: { type: String, enum: ["single", "multi_agent"], default: "single" },
        delegationDepth: { type: Number, default: 0 },
        progress: { type: Number, default: 0, min: 0, max: 100 },
        conversationId: { type: String, default: null },
        scheduleId: { type: String, default: null },
        triggerSource: { type: String, enum: ["manual", "chat", "schedule", "webhook", "followup", "coordinator"], default: "manual" },
        title: { type: String, required: true, maxlength: 200 },
        objective: { type: String, required: true, maxlength: 4000 },
        description: { type: String, default: "", maxlength: 4000 },
        status: { type: String, enum: TASK_STATES, default: "queued", index: true },
        priority: { type: String, enum: ["low", "normal", "high", "urgent"], default: "normal" },
        executionPlan: { type: [Schema.Types.Mixed], default: [] },
        currentStep: { type: Number, default: 0 },
        retryCount: { type: Number, default: 0 },
        maxRetries: { type: Number, default: 2 },
        checkpoint: { type: Schema.Types.Mixed, default: null },
        sharedContext: { type: String, default: "" },
        finalResult: { type: String, default: "" },
        error: { type: String, default: "" },
        executionLogs: { type: [Schema.Types.Mixed], default: [] },
        browserActivity: { type: [Schema.Types.Mixed], default: [] },
        sourceReferences: { type: [Schema.Types.Mixed], default: [] },
        searchTelemetry: { type: Schema.Types.Mixed, default: null },
        generatedFiles: { type: [Schema.Types.Mixed], default: [] },
        reassignmentHistory: { type: [Schema.Types.Mixed], default: [] },
        pendingApprovalId: { type: String, default: null },
        leaseOwner: { type: String, default: null },
        leaseExpiresAt: { type: Date, default: null },
        lastHeartbeatAt: { type: Date, default: null },
        startedAt: { type: Date, default: null },
        completedAt: { type: Date, default: null },
        durationMs: { type: Number, default: 0 },
    },
    { timestamps: true }
);
taskSchema.index({ userId: 1, status: 1, createdAt: -1 });
taskSchema.index({ userId: 1, parentTaskId: 1, createdAt: 1 });
taskSchema.index({ status: 1, leaseExpiresAt: 1 });

const taskStepSchema = new Schema(
    {
        taskId: { type: String, required: true, index: true },
        userId: { type: String, required: true, index: true },
        stepNumber: { type: Number, required: true },
        description: { type: String, default: "" },
        toolName: { type: String, default: "" },
        idempotencyKey: { type: String, default: "" },
        input: { type: Schema.Types.Mixed, default: null },
        output: { type: Schema.Types.Mixed, default: null },
        status: { type: String, enum: ["pending", "running", "waiting_approval", "completed", "failed", "skipped"], default: "pending" },
        durationMs: { type: Number, default: 0 },
        error: { type: String, default: "" },
    },
    { timestamps: true }
);
taskStepSchema.index({ taskId: 1, stepNumber: 1 }, { unique: true });

const memorySchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        agentId: { type: String, default: null, index: true },
        category: { type: String, enum: MEMORY_CATEGORIES, required: true, default: "semantic" },
        content: { type: String, required: true, maxlength: 4000 },
        normalizedHash: { type: String, index: true },
        embedding: { type: [Number], default: [] },
        importance: { type: Number, default: 0.6, min: 0, max: 1 },
        confidence: { type: Number, default: 0.8, min: 0, max: 1 },
        source: { type: String, default: "manual" },
        sourceId: { type: String, default: null },
        relatedEntities: { type: [String], default: [] },
        lastAccessedAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
);
memorySchema.index({ userId: 1, category: 1, updatedAt: -1 });
memorySchema.index({ userId: 1, normalizedHash: 1 });

const scheduledJobSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        agentId: { type: String, required: true, index: true },
        name: { type: String, required: true, maxlength: 160 },
        objective: { type: String, required: true, maxlength: 4000 },
        scheduleType: { type: String, enum: ["once", "cron", "interval"], required: true, default: "cron" },
        cronExpression: { type: String, default: "0 9 * * *" },
        intervalMinutes: { type: Number, default: 60, min: 1, max: 43200 },
        runAt: { type: Date, default: null },
        timezone: { type: String, default: "UTC" },
        enabled: { type: Boolean, default: true, index: true },
        nextRunAt: { type: Date, default: null, index: true },
        lastRunAt: { type: Date, default: null },
        lastTaskId: { type: String, default: null },
        runCount: { type: Number, default: 0 },
        recurrenceMeta: { type: Schema.Types.Mixed, default: {} },
    },
    { timestamps: true }
);
scheduledJobSchema.index({ enabled: 1, nextRunAt: 1 });
scheduledJobSchema.index({ userId: 1, createdAt: -1 });

const integrationSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        provider: { type: String, enum: ["gmail", "google_calendar", "google_drive", "github", "http_api"], required: true },
        status: { type: String, enum: ["connected", "disconnected", "error", "needs_configuration"], default: "disconnected" },
        accountLabel: { type: String, default: "" },
        grantedScopes: { type: [String], default: [] },
        encryptedAccessToken: { type: String, default: "" },
        encryptedRefreshToken: { type: String, default: "" },
        tokenExpiresAt: { type: Date, default: null },
        config: { type: Schema.Types.Mixed, default: {} },
        lastSyncedAt: { type: Date, default: null },
        lastHealthCheckAt: { type: Date, default: null },
        lastError: { type: String, default: "" },
    },
    { timestamps: true }
);
integrationSchema.index({ userId: 1, provider: 1 }, { unique: true });

const approvalSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        taskId: { type: String, required: true, index: true },
        agentId: { type: String, required: true },
        stepNumber: { type: Number, default: 1 },
        toolName: { type: String, required: true },
        requestedAction: { type: String, required: true },
        args: { type: Schema.Types.Mixed, default: {} },
        reason: { type: String, default: "" },
        status: { type: String, enum: ["pending", "approved", "rejected", "expired"], default: "pending", index: true },
        expiresAt: { type: Date, required: true },
        decidedAt: { type: Date, default: null },
        decisionNote: { type: String, default: "" },
    },
    { timestamps: true }
);
approvalSchema.index({ userId: 1, status: 1, createdAt: -1 });

const activityEventSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        agentId: { type: String, default: null, index: true },
        parentTaskId: { type: String, default: null, index: true },
        taskId: { type: String, default: null, index: true },
        taskStepId: { type: String, default: null },
        eventType: { type: String, required: true, index: true },
        status: { type: String, enum: ["pending", "running", "completed", "failed", "warning", "info"], default: "info", index: true },
        severity: { type: String, enum: ["info", "success", "warning", "error"], default: "info" },
        description: { type: String, required: true },
        metadata: { type: Schema.Types.Mixed, default: {} },
    },
    { timestamps: true }
);
activityEventSchema.index({ userId: 1, createdAt: -1 });

const notificationSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        title: { type: String, required: true, maxlength: 160 },
        message: { type: String, required: true, maxlength: 1000 },
        category: { type: String, enum: ["task", "approval", "schedule", "memory", "integration", "system"], default: "task" },
        read: { type: Boolean, default: false, index: true },
        relatedTaskId: { type: String, default: null },
        relatedApprovalId: { type: String, default: null },
        actionUrl: { type: String, default: "" },
    },
    { timestamps: true }
);
notificationSchema.index({ userId: 1, read: 1, createdAt: -1 });

const generatedFileSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        taskId: { type: String, default: null, index: true },
        agentId: { type: String, default: null },
        conversationId: { type: String, default: null },
        reportId: { type: String, default: null },
        originalName: { type: String, required: true },
        storageRelPath: { type: String, required: true },
        format: { type: String, required: true, lowercase: true },
        mimeType: { type: String, required: true },
        size: { type: Number, default: 0 },
        category: { type: String, enum: ["upload", "report", "image", "document", "other"], default: "document", index: true },
        folder: { type: String, default: "general", maxlength: 80 },
        tags: { type: [String], default: [] },
        sourceType: { type: String, enum: ["generated", "uploaded", "image_generation", "report_export"], default: "generated" },
        provider: { type: String, default: "" },
        model: { type: String, default: "" },
        prompt: { type: String, default: "" },
    },
    { timestamps: true }
);
generatedFileSchema.index({ userId: 1, format: 1, createdAt: -1 });
generatedFileSchema.index({ userId: 1, category: 1, createdAt: -1 });

const reportSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        agentId: { type: String, default: null, index: true },
        taskId: { type: String, default: null, index: true },
        fileId: { type: String, default: null },
        title: { type: String, required: true, trim: true, maxlength: 200 },
        format: { type: String, enum: ["md", "pdf", "docx", "csv", "json", "html"], required: true, default: "md" },
        folder: { type: String, default: "research", maxlength: 80 },
        tags: { type: [String], default: [] },
        executiveSummary: { type: String, default: "", maxlength: 10000 },
        sections: { type: [Schema.Types.Mixed], default: [] },
        tables: { type: [Schema.Types.Mixed], default: [] },
        findings: { type: [String], default: [] },
        references: { type: [Schema.Types.Mixed], default: [] },
        conclusions: { type: String, default: "", maxlength: 10000 },
        markdownPreview: { type: String, default: "" },
        generationMetadata: { type: Schema.Types.Mixed, default: {} },
    },
    { timestamps: true }
);
reportSchema.index({ userId: 1, createdAt: -1 });
reportSchema.index({ userId: 1, format: 1 });

const modelProviderSchema = new Schema(
    {
        userId: { type: String, required: true, index: true },
        providerId: { type: String, required: true, index: true },
        modelId: { type: String, required: true },
        modality: { type: String, enum: ["text", "image", "embedding"], required: true, default: "text" },
        requestCount: { type: Number, default: 0 },
        errorCount: { type: Number, default: 0 },
        inputTokens: { type: Number, default: 0 },
        outputTokens: { type: Number, default: 0 },
        totalTokens: { type: Number, default: 0 },
        imagesGenerated: { type: Number, default: 0 },
        lastUsedAt: { type: Date, default: null },
        lastError: { type: String, default: "" },
    },
    { timestamps: true }
);
modelProviderSchema.index({ userId: 1, providerId: 1, modelId: 1 }, { unique: true });

export const MongooseModels = {
    users: mongoose.models.User || mongoose.model("User", userSchema),
    agents: mongoose.models.Agent || mongoose.model("Agent", agentSchema),
    conversations: mongoose.models.Conversation || mongoose.model("Conversation", conversationSchema),
    messages: mongoose.models.Message || mongoose.model("Message", messageSchema),
    tasks: mongoose.models.Task || mongoose.model("Task", taskSchema),
    taskSteps: mongoose.models.TaskStep || mongoose.model("TaskStep", taskStepSchema),
    memories: mongoose.models.Memory || mongoose.model("Memory", memorySchema),
    scheduledJobs: mongoose.models.ScheduledJob || mongoose.model("ScheduledJob", scheduledJobSchema),
    integrations: mongoose.models.Integration || mongoose.model("Integration", integrationSchema),
    approvals: mongoose.models.Approval || mongoose.model("Approval", approvalSchema),
    activityEvents: mongoose.models.ActivityEvent || mongoose.model("ActivityEvent", activityEventSchema),
    notifications: mongoose.models.Notification || mongoose.model("Notification", notificationSchema),
    generatedFiles: mongoose.models.GeneratedFile || mongoose.model("GeneratedFile", generatedFileSchema),
    reports: mongoose.models.Report || mongoose.model("Report", reportSchema),
    modelProviders: mongoose.models.ModelProvider || mongoose.model("ModelProvider", modelProviderSchema),
};
