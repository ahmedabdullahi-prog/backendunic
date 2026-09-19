// server/controller/NotificationDebugController.js
// ─────────────────────────────────────────────────────────────────────────────
// Debug endpoints for testing the notification system
// IMPORTANT: Remove these routes in production!
// ─────────────────────────────────────────────────────────────────────────────

import Notification from "../model/Notification.js";
import NotificationDelivery from "../model/NotificationDelivery.js";
import { getIO } from "../socket/socketEmitter.js";

/**
 * Create a test notification for the current user
 * POST /api/debug/notifications/test
 * Body: { title, message, type }
 */
export const createTestNotification = async (req, res) => {
    try {
        const { title = "Test Notification", message = "This is a test", type = "system" } = req.body;
        const userId = req.user._id;

        // Create notification document
        const notification = new Notification({
            type,
            titleKey: "test.title",
            messageKey: "test.message",
            title,
            message,
            titleResolved: title,
            messageResolved: message,
            titleParams: {},
            messageParams: {},
            recipientType: "user",
            recipients: [userId],
            senderId: userId,
        });
        await notification.save();

        // Create delivery
        const delivery = new NotificationDelivery({
            notificationId: notification._id,
            userId,
            isRead: false,
            dismissed: false,
        });
        await delivery.save();

        // Emit via socket
        getIO().to(`user:${userId.toString()}`).emit("notification:new", {
            _id: notification._id,
            deliveryId: delivery._id,
            type,
            title,
            message,
            titleKey: "test.title",
            messageKey: "test.message",
            titleResolved: title,
            messageResolved: message,
            isRead: false,
            createdAt: notification.createdAt,
            actionUrl: null,
        });

        // Push updated count
        const count = await NotificationDelivery.countDocuments({
            userId,
            dismissed: false,
            isRead: false,
        });
        getIO().to(`user:${userId.toString()}`).emit("notification:unread_count", { count });

        res.json({
            success: true,
            notification,
            delivery,
            message: `Test notification created for user ${userId}. Check your notification panel.`,
        });
    } catch (err) {
        console.error("createTestNotification:", err);
        res.status(500).json({ message: "Failed to create test notification", error: err.message });
    }
};

/**
 * Get debug info about user's notifications
 * GET /api/debug/notifications/stats
 */
export const getNotificationStats = async (req, res) => {
    try {
        const userId = req.user._id;

        const totalDeliveries = await NotificationDelivery.countDocuments({ userId });
        const unreadDeliveries = await NotificationDelivery.countDocuments({ userId, isRead: false });
        const dismissedDeliveries = await NotificationDelivery.countDocuments({ userId, dismissed: true });

        const recentNotifications = await NotificationDelivery.find({ userId })
            .sort({ createdAt: -1 })
            .limit(5)
            .lean();

        res.json({
            userId,
            stats: {
                total: totalDeliveries,
                unread: unreadDeliveries,
                dismissed: dismissedDeliveries,
                read: totalDeliveries - unreadDeliveries - dismissedDeliveries,
            },
            recentNotifications,
        });
    } catch (err) {
        console.error("getNotificationStats:", err);
        res.status(500).json({ message: "Failed to get stats", error: err.message });
    }
};

/**
 * Clear all notifications for testing
 * DELETE /api/debug/notifications/clear-all
 */
export const clearAllNotificationsDebug = async (req, res) => {
    try {
        const userId = req.user._id;
        const result = await NotificationDelivery.deleteMany({ userId });

        res.json({
            success: true,
            deletedCount: result.deletedCount,
            message: `Cleared ${result.deletedCount} notifications`,
        });
    } catch (err) {
        console.error("clearAllNotificationsDebug:", err);
        res.status(500).json({ message: "Failed to clear notifications", error: err.message });
    }
};

/**
 * Test socket connection
 * GET /api/debug/notifications/socket-test
 */
export const socketConnectionTest = async (req, res) => {
    try {
        const userId = req.user._id;
        const io = getIO();

        // Try to emit to this specific user
        io.to(`user:${userId.toString()}`).emit("notification:socket_test", {
            message: "Socket connection test from server",
            timestamp: new Date().toISOString(),
            userId: userId.toString(),
        });

        res.json({
            success: true,
            message: "Socket test message sent. Check browser console.",
            userId: userId.toString(),
        });
    } catch (err) {
        console.error("socketConnectionTest:", err);
        res.status(500).json({ message: "Socket test failed", error: err.message });
    }
};
