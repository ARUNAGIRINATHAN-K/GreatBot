import path from "node:path";
import mongoose from "mongoose";
import { env } from "./env.js";
import { LocalStore } from "../db/localStore.js";

let mode = "local"; // "mongodb" | "local"
let localStore = new LocalStore(env.isTest ? null : path.join(env.dataDir, "store.json"));

export function getDatabaseMode() {
    return mode;
}

export function getLocalStore() {
    return localStore;
}

export function resetLocalStore(filePath = null) {
    localStore = new LocalStore(filePath);
    mode = "local";
    return localStore;
}

export async function connectDatabase() {
    if (!env.mongodbUri || env.isTest) {
        mode = "local";
        if (!env.isTest) {
            console.info(`[GreatBot DB] MONGODB_URI not set — using durable local disk store (${path.join(env.dataDir, "store.json")})`);
        }
        return { mode };
    }

    try {
        mongoose.set("bufferCommands", false);
        await mongoose.connect(env.mongodbUri, {
            serverSelectionTimeoutMS: 4000,
        });
        mode = "mongodb";
        console.info("[GreatBot DB] Connected to MongoDB");
        return { mode };
    } catch (err) {
        mode = "local";
        console.warn(`[GreatBot DB] MongoDB unreachable (${err.message}) — falling back to durable local disk store`);
        return { mode, fallbackReason: err.message };
    }
}

export async function disconnectDatabase() {
    if (mode === "mongodb" && mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
    }
}
