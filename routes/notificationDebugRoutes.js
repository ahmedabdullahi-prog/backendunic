// server/routes/notificationDebugRoutes.js
// ─────────────────────────────────────────────────────────────────────────────
// Debug routes for testing the notification system
// IMPORTANT: Remove this route from server.js in production!
// Only use during development.
// ─────────────────────────────────────────────────────────────────────────────

import express from "express";
import {
    createTestNotification,
    getNotificationStats,
    clearAllNotificationsDebug,
    socketConnectionTest,
} from "../controller/NotificationDebugController.js";
import { protect } from "../middleware/AuthMiddleware.js";

const router = express.Router();

// All debug routes require authentication
router.use(protect);

// Create a test notification
router.post("/test", createTestNotification);

// Get notification statistics
router.get("/stats", getNotificationStats);

// Clear all notifications (for testing)
router.delete("/clear-all", clearAllNotificationsDebug);

// Test socket connection
router.get("/socket-test", socketConnectionTest);

export default router;
