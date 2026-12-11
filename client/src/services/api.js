import axios from "axios";

// Keep JWT access token strictly in JS memory (never localStorage or sessionStorage)
let memoryAccessToken = "";
let unauthorizedHandler = null;

export function setAccessToken(token) {
    memoryAccessToken = token || "";
}

export function getAccessToken() {
    return memoryAccessToken;
}

export function setUnauthorizedHandler(fn) {
    unauthorizedHandler = typeof fn === "function" ? fn : null;
}

export const api = axios.create({
    baseURL: "/api/v1",
    withCredentials: true,
    headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "GreatBot-Client",
    },
});

api.interceptors.request.use((config) => {
    if (memoryAccessToken) {
        config.headers.Authorization = `Bearer ${memoryAccessToken}`;
    }
    return config;
});

let refreshPromise = null;

api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const original = error.config;
        const status = error.response?.status;
        const isAuthRoute =
            original?.url?.includes("/auth/login") ||
            original?.url?.includes("/auth/register") ||
            original?.url?.includes("/auth/refresh") ||
            original?.url?.includes("/auth/session");

        if (status === 401 && !original?._retry && !isAuthRoute) {
            original._retry = true;
            try {
                if (!refreshPromise) {
                    refreshPromise = api
                        .post("/auth/refresh")
                        .then((res) => {
                            setAccessToken(res.data.accessToken);
                            return res.data.accessToken;
                        })
                        .finally(() => {
                            refreshPromise = null;
                        });
                }
                const nextToken = await refreshPromise;
                original.headers.Authorization = `Bearer ${nextToken}`;
                return api(original);
            } catch {
                setAccessToken("");
                unauthorizedHandler?.();
            }
        }

        const message = error.response?.data?.error || error.message || "Request failed";
        return Promise.reject(new Error(message));
    }
);

export async function downloadAuthenticatedFile(fileId, filename) {
    const res = await api.get(`/files/${fileId}/download`, { responseType: "blob" });
    const blobUrl = URL.createObjectURL(res.data);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = filename || "download";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}
