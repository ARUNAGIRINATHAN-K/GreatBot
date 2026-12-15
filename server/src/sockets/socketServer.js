import { Server as SocketIOServer } from "socket.io";
import { verifyAccessToken } from "../middleware/auth.js";
import { repos } from "../db/repositories.js";

let ioInstance = null;

export function initSocketServer(httpServer, allowedOrigins = []) {
    const originOption =
        typeof allowedOrigins === "function"
            ? allowedOrigins
            : (origin, callback) => {
                  if (!origin || allowedOrigins.includes(origin)) {
                      return callback(null, true);
                  }
                  return callback(new Error("Origin not allowed"), false);
              };

    ioInstance = new SocketIOServer(httpServer, {
        cors: {
            origin: originOption,
            credentials: true,
        },
        path: "/socket.io",
    });

    ioInstance.use(async (socket, next) => {
        try {
            const token =
                socket.handshake.auth?.token ||
                (socket.handshake.headers?.authorization || "").replace(/^Bearer\s+/i, "");
            if (!token) {
                return next(new Error("Authentication required"));
            }
            const payload = verifyAccessToken(token);
            const user = await repos.users.findById(payload.sub);
            if (!user || user.status === "suspended") {
                return next(new Error("Invalid session"));
            }
            if ((user.authMeta?.tokenVersion || 0) !== (payload.tv || 0)) {
                return next(new Error("Session revoked"));
            }
            socket.data.userId = String(user._id);
            return next();
        } catch {
            return next(new Error("Unauthorized socket connection"));
        }
    });

    ioInstance.on("connection", (socket) => {
        const userId = socket.data.userId;
        socket.join(`user:${userId}`);
        socket.emit("connected", { userId, timestamp: new Date().toISOString() });
    });

    return ioInstance;
}

export function getSocketServer() {
    return ioInstance;
}

export function emitToUser(userId, event, payload) {
    if (!ioInstance || !userId) return;
    ioInstance.to(`user:${String(userId)}`).emit(event, payload);
}
