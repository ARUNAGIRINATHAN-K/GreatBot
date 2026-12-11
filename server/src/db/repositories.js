import { getDatabaseMode, getLocalStore } from "../config/database.js";
import { MongooseModels } from "../models/schemas.js";

function normalizeDoc(doc) {
    if (!doc) return null;
    const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
    if (obj._id && typeof obj._id !== "string") {
        obj._id = String(obj._id);
    }
    return obj;
}

function createRepository(collectionName) {
    const model = MongooseModels[collectionName];

    return {
        async create(data) {
            if (getDatabaseMode() === "mongodb") {
                const created = await model.create(data);
                return normalizeDoc(created);
            }
            return getLocalStore().create(collectionName, data);
        },

        async find(filter = {}, options = {}) {
            if (getDatabaseMode() === "mongodb") {
                let q = model.find(filter);
                if (options.sort) q = q.sort(options.sort);
                if (options.skip) q = q.skip(options.skip);
                if (options.limit) q = q.limit(options.limit);
                const docs = await q.lean();
                return docs.map(normalizeDoc);
            }
            return getLocalStore().find(collectionName, filter, options);
        },

        async findOne(filter = {}, options = {}) {
            if (getDatabaseMode() === "mongodb") {
                let q = model.findOne(filter);
                if (options.sort) q = q.sort(options.sort);
                const doc = await q.lean();
                return normalizeDoc(doc);
            }
            return getLocalStore().findOne(collectionName, filter, options);
        },

        async findById(id) {
            if (!id) return null;
            return this.findOne({ _id: String(id) });
        },

        async count(filter = {}) {
            if (getDatabaseMode() === "mongodb") {
                return model.countDocuments(filter);
            }
            return getLocalStore().count(collectionName, filter);
        },

        async updateOne(filter, update, options = {}) {
            if (getDatabaseMode() === "mongodb") {
                const doc = await model.findOneAndUpdate(filter, update, {
                    new: true,
                    upsert: Boolean(options.upsert),
                    runValidators: true,
                }).lean();
                return normalizeDoc(doc);
            }
            return getLocalStore().updateOne(collectionName, filter, update, options);
        },

        async updateMany(filter, update) {
            if (getDatabaseMode() === "mongodb") {
                const res = await model.updateMany(filter, update);
                return { modifiedCount: res.modifiedCount || 0 };
            }
            return getLocalStore().updateMany(collectionName, filter, update);
        },

        async deleteOne(filter) {
            if (getDatabaseMode() === "mongodb") {
                const res = await model.deleteOne(filter);
                return { deletedCount: res.deletedCount || 0 };
            }
            return getLocalStore().deleteOne(collectionName, filter);
        },

        async deleteMany(filter) {
            if (getDatabaseMode() === "mongodb") {
                const res = await model.deleteMany(filter);
                return { deletedCount: res.deletedCount || 0 };
            }
            return getLocalStore().deleteMany(collectionName, filter);
        },
    };
}

export const repos = {
    users: createRepository("users"),
    agents: createRepository("agents"),
    conversations: createRepository("conversations"),
    messages: createRepository("messages"),
    tasks: createRepository("tasks"),
    taskSteps: createRepository("taskSteps"),
    memories: createRepository("memories"),
    scheduledJobs: createRepository("scheduledJobs"),
    integrations: createRepository("integrations"),
    approvals: createRepository("approvals"),
    activityEvents: createRepository("activityEvents"),
    notifications: createRepository("notifications"),
    generatedFiles: createRepository("generatedFiles"),
    reports: createRepository("reports"),
    modelProviders: createRepository("modelProviders"),
};
