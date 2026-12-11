import { Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import { AuthProvider } from "./context/AuthContext.jsx";
import { SocketProvider } from "./context/SocketContext.jsx";
import { ProtectedRoute } from "./components/layout/ProtectedRoute.jsx";
import { LoginPage } from "./pages/LoginPage.jsx";
import { DashboardPage } from "./pages/DashboardPage.jsx";
import { BotsPage } from "./pages/BotsPage.jsx";
import { BotWizardPage } from "./pages/BotWizardPage.jsx";
import { BotChatPage } from "./pages/BotChatPage.jsx";
import { TasksPage } from "./pages/TasksPage.jsx";
import { TaskDetailPage } from "./pages/TaskDetailPage.jsx";
import { FilesPage } from "./pages/FilesPage.jsx";
import { ResearchReportsPage } from "./pages/ResearchReportsPage.jsx";
import { ModelsProvidersPage } from "./pages/ModelsProvidersPage.jsx";
import { MemoryPage } from "./pages/MemoryPage.jsx";
import { SchedulesPage } from "./pages/SchedulesPage.jsx";
import { IntegrationsPage } from "./pages/IntegrationsPage.jsx";
import { ActivityPage } from "./pages/ActivityPage.jsx";
import { NotificationsPage } from "./pages/NotificationsPage.jsx";
import { SettingsPage } from "./pages/SettingsPage.jsx";

export default function App() {
    return (
        <AuthProvider>
            <SocketProvider>
                <Toaster
                    position="top-right"
                    toastOptions={{
                        style: {
                            background: "#18181b",
                            color: "#f4f4f5",
                            border: "1px solid #27272a",
                            fontSize: "13px",
                        },
                    }}
                />
                <Routes>
                        <Route path="/login" element={<LoginPage />} />
                        <Route
                            path="/"
                            element={
                                <ProtectedRoute>
                                    <DashboardPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/bots"
                            element={
                                <ProtectedRoute>
                                    <BotsPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/bots/new"
                            element={
                                <ProtectedRoute>
                                    <BotWizardPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/bots/:id/edit"
                            element={
                                <ProtectedRoute>
                                    <BotWizardPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/bots/:botId/chat"
                            element={
                                <ProtectedRoute>
                                    <BotChatPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/tasks"
                            element={
                                <ProtectedRoute>
                                    <TasksPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/tasks/:id"
                            element={
                                <ProtectedRoute>
                                    <TaskDetailPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/memory"
                            element={
                                <ProtectedRoute>
                                    <MemoryPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/schedules"
                            element={
                                <ProtectedRoute>
                                    <SchedulesPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/integrations"
                            element={
                                <ProtectedRoute>
                                    <IntegrationsPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/activity"
                            element={
                                <ProtectedRoute>
                                    <ActivityPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/notifications"
                            element={
                                <ProtectedRoute>
                                    <NotificationsPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/files"
                            element={
                                <ProtectedRoute>
                                    <FilesPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/reports"
                            element={
                                <ProtectedRoute>
                                    <ResearchReportsPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/models"
                            element={
                                <ProtectedRoute>
                                    <ModelsProvidersPage />
                                </ProtectedRoute>
                            }
                        />
                        <Route
                            path="/settings"
                            element={
                                <ProtectedRoute>
                                    <SettingsPage />
                                </ProtectedRoute>
                            }
                        />
                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
            </SocketProvider>
        </AuthProvider>
    );
}
