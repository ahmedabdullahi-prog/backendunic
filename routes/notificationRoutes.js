// server/routes/notificationRoutes.js
import express from "express";
import {
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  dismissNotification,
  clearAllNotifications,
  adminSendNotification,
  adminGetAllNotifications,
  adminDeleteNotification,
} from "../controller/NotificationController.js";
import { protect } from "../middleware/AuthMiddleware.js";

const router = express.Router();
router.use(protect); // all routes require login

// ── User routes ───────────────────────────────────────────────────────────────
router.get("/", getNotifications);       // GET  paginated list
router.get("/unread-count", getUnreadCount);         // GET  badge number
router.patch("/read-all", markAllAsRead);          // PATCH mark all read
router.delete("/clear-all", clearAllNotifications);  // DELETE clear all
router.patch("/:id/read", markAsRead);             // PATCH single read
router.delete("/:id", dismissNotification);    // DELETE single dismiss

// ── Admin routes ──────────────────────────────────────────────────────────────
router.post("/admin/send", adminSendNotification);    // send/broadcast
router.get("/admin/all", adminGetAllNotifications);  // view all
router.delete("/admin/:id", adminDeleteNotification);   // delete any

export default router;