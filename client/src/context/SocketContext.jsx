import { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { io } from "socket.io-client";
import toast from "react-hot-toast";
import { useAuth } from "./AuthContext.jsx";
import { api, getAccessToken } from "../services/api.js";

const SocketContext = createContext(null);

export function SocketProvider({ children }) {
    const { user } = useAuth();
    const [connected, setConnected] = useState(false);
    const [unreadNotifications, setUnreadNotifications] = useState(0);
    const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
    const socketRef = useRef(null);
    const listenersRef = useRef(new Map());

    const refreshCounters = useCallback(async () => {
        if (!user) {
            setUnreadNotifications(0);
            setPendingApprovalsCount(0);
            return;
        }
        try {
            const [notifRes, appRes] = await Promise.all([
                api.get("/notifications?unread=1"),
                api.get("/approvals?status=pending"),
            ]);
            setUnreadNotifications(notifRes.data.unreadCount || 0);
            setPendingApprovalsCount((appRes.data.approvals || []).length);
        } catch {
            // Silent background badge refresh
        }
    }, [user]);

    const subscribe = useCallback((eventName, handler) => {
        if (!listenersRef.current.has(eventName)) {
            listenersRef.current.set(eventName, new Set());
        }
        listenersRef.current.get(eventName).add(handler);
        return () => {
            listenersRef.current.get(eventName)?.delete(handler);
        };
    }, []);

    const dispatchLocal = useCallback((eventName, payload) => {
        const set = listenersRef.current.get(eventName);
        if (!set) return;
        for (const fn of set) {
            try {
                fn(payload);
            } catch {
                // Isolate listener errors
            }
        }
    }, []);

    useEffect(() => {
        if (!user) {
            socketRef.current?.disconnect();
            socketRef.current = null;
            setConnected(false);
            setUnreadNotifications(0);
            setPendingApprovalsCount(0);
            return;
        }

        let cancelled = false;
        let pollTimer = null;

        refreshCounters();

        const token = getAccessToken();
        if (!token) return;

        async function connectRealtime() {
            const explicitSocketUrl = import.meta.env.VITE_SOCKET_URL || "";
            let shouldUseSocketIo = Boolean(explicitSocketUrl);

            if (!shouldUseSocketIo) {
                try {
                    const res = await fetch("/api/ready", { credentials: "same-origin" });
                    if (res.ok) {
                        const readyData = await res.json();
                        shouldUseSocketIo = readyData?.realtime === "socketio";
                    }
                } catch {
                    shouldUseSocketIo = false;
                }
            }

            if (cancelled) return;

            if (!shouldUseSocketIo) {
                // Serverless mode (e.g. Vercel): skip /socket.io polling and refresh counters periodically
                setConnected(false);
                pollTimer = setInterval(() => {
                    refreshCounters();
                }, 30_000);
                return;
            }

            const socket = io(explicitSocketUrl || undefined, {
                path: "/socket.io",
                auth: { token },
                reconnection: true,
                reconnectionAttempts: 3,
                reconnectionDelay: 2000,
            });
            socketRef.current = socket;

            socket.on("connect", () => setConnected(true));
            socket.on("disconnect", () => setConnected(false));
            socket.on("connect_error", () => setConnected(false));

            const events = [
                "task:updated",
                "task:step",
                "approval:created",
                "approval:resolved",
                "notification:created",
                "activity:created",
                "report:created",
                "file:created",
                "schedule:triggered",
            ];

            for (const ev of events) {
                socket.on(ev, (payload) => {
                    dispatchLocal(ev, payload);
                    if (ev === "notification:created") {
                        setUnreadNotifications((c) => c + 1);
                        if (payload?.title) {
                            toast(payload.title, { icon: payload.category === "approval" ? "⚠️" : "🔔" });
                        }
                    } else if (ev === "approval:created") {
                        setPendingApprovalsCount((c) => c + 1);
                    } else if (ev === "approval:resolved") {
                        setPendingApprovalsCount((c) => Math.max(0, c - 1));
                    }
                });
            }
        }

        connectRealtime();

        return () => {
            cancelled = true;
            if (pollTimer) clearInterval(pollTimer);
            socketRef.current?.disconnect();
            socketRef.current = null;
            setConnected(false);
        };
    }, [user, refreshCounters, dispatchLocal]);

    return (
        <SocketContext.Provider
            value={{
                connected,
                unreadNotifications,
                setUnreadNotifications,
                pendingApprovalsCount,
                setPendingApprovalsCount,
                refreshCounters,
                subscribe,
            }}
        >
            {children}
        </SocketContext.Provider>
    );
}

export function useSocket() {
    const ctx = useContext(SocketContext);
    if (!ctx) throw new Error("useSocket must be used inside SocketProvider");
    return ctx;
}
