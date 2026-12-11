import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { api, setAccessToken } from "../services/api.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    const bootstrapSession = useCallback(async () => {
        try {
            const { data } = await api.post("/auth/refresh");
            setAccessToken(data.accessToken);
            setUser(data.user);
        } catch {
            setAccessToken("");
            setUser(null);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        bootstrapSession();
    }, [bootstrapSession]);

    const login = useCallback(async (email, password) => {
        const { data } = await api.post("/auth/login", { email, password });
        setAccessToken(data.accessToken);
        setUser(data.user);
        return data.user;
    }, []);

    const signup = useCallback(async (name, email, password) => {
        const { data } = await api.post("/auth/register", { name, email, password });
        setAccessToken(data.accessToken);
        setUser(data.user);
        return data.user;
    }, []);

    const logout = useCallback(async () => {
        try {
            await api.post("/auth/logout");
        } catch {
            // Ignore network errors on logout
        } finally {
            setAccessToken("");
            setUser(null);
        }
    }, []);

    const refreshUser = useCallback(async () => {
        try {
            const { data } = await api.get("/auth/me");
            setUser(data.user);
            return data.user;
        } catch {
            return null;
        }
    }, []);

    return (
        <AuthContext.Provider value={{ user, loading, login, signup, logout, setUser, refreshUser }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
    return ctx;
}
