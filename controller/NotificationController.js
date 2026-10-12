// server/controller/NotificationController.js
// ─────────────────────────────────────────────────────────────────────────────
// Changes from original:
//   • getNotifications now includes titleResolved / messageResolved in the
//     response shape so the frontend can display readable text immediately.
//   • dismissNotification uses req.params.id (route uses /:id, not /:deliveryId)
//     to stay consistent with the router definition.
//   • markAsRead likewise uses req.params.id.
//   • _pushCount signature simplified (role param was unused).
// ─────────────────────────────────────────────────────────────────────────────

import Notification         from "../model/Notification.js";
import NotificationDelivery from "../model/NotificationDelivery.js";
import User                 from "../model/User.js";
import { createNotification, countForUser } from "../services/notificationService.js";
import { getIO } from "../socket/socketEmitter.js";

// ── Push updated count to user's socket room ──────────────────────────────────
const _pushCount = async (userId) => {
  try {
    const count = await countForUser(userId);
    getIO().to(`user:${userId.toString()}`).emit("notification:unread_count", { count });
  } catch (_) { /* socket may not be ready */ }
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/notifications
// ─────────────────────────────────────────────────────────────────────────────
export const getNotifications = async (req, res) => {
  try {
    const { page = 1, limit = 20, type, unreadOnly, search, dateFrom, dateTo } = req.query;
    const skip = (Number(page) - 1) * Number(limit);

    const deliveryFilter = { userId: req.user._id, dismissed: false };
    if (unreadOnly === "true") deliveryFilter.isRead = false;

    const postFilter = {};
    if (type && type !== "all") postFilter["notification.type"] = type;
    if (search?.trim()) {
      const r = new RegExp(search.trim(), "i");
      postFilter.$or = [
        { "notification.titleResolved":   r },
        { "notification.messageResolved": r },
        { "notification.titleKey":        r },
        { "notification.messageKey":      r },
      ];
    }
    if (dateFrom || dateTo) {
      postFilter["notification.createdAt"] = {};
      if (dateFrom) postFilter["notification.createdAt"].$gte = new Date(dateFrom);
      if (dateTo)   postFilter["notification.createdAt"].$lte = new Date(dateTo);
    }

    const [result] = await NotificationDelivery.aggregate([
      { $match: deliveryFilter },
      { $lookup: { from: "notifications", localField: "notificationId", foreignField: "_id", as: "notification" } },
      { $unwind: "$notification" },
      { $match: postFilter },
      { $sort: { "notification.createdAt": -1 } },
      {
        $facet: {
          data: [{ $skip: skip }, { $limit: Number(limit) }],
          meta: [{ $count: "total" }],
          unread: [{ $match: { isRead: false } }, { $count: "count" }],
        },
      },
    ]);

    const total       = result.meta[0]?.total   ?? 0;
    const unreadCount = result.unread[0]?.count  ?? 0;

    const notifications = result.data.map((d) => ({
      // Delivery fields
      _id:            d._id,            // kept for legacy compat
      deliveryId:     d._id,
      notificationId: d.notificationId,
      isRead:         d.isRead,
      readAt:         d.readAt,
      createdAt:      d.notification.createdAt,

      // i18n key fields
      titleKey:      d.notification.titleKey,
      messageKey:    d.notification.messageKey,
      titleParams:   d.notification.titleParams   ?? {},
      messageParams: d.notification.messageParams ?? {},

      // Pre-resolved text — ALWAYS populated, never a raw key
      title:   d.notification.titleResolved   || d.notification.titleKey,
      message: d.notification.messageResolved || d.notification.messageKey,

      // Meta
      type:          d.notification.type,
      recipientType: d.notification.recipientType,
      actionUrl:     d.notification.actionUrl ?? null,
      senderId:      d.notification.senderId,
    }));

    res.json({
      notifications,
      unreadCount,
      pagination: {
        page:       Number(page),
        limit:      Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
        hasMore:    skip + notifications.length < total,
      },
    });
  } catch (err) {
    console.error("getNotifications:", err);
    res.status(500).json({ message: "Failed to fetch notifications" });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/notifications/unread-count
// ─────────────────────────────────────────────────────────────────────────────
export const getUnreadCount = async (req, res) => {
  try {
    const count = await countForUser(req.user._id);
    res.json({ count });
  } catch (err) {
    console.error("getUnreadCount:", err);
    res.status(500).json({ message: "Failed to fetch unread count" });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/notifications/:id/read
// ─────────────────────────────────────────────────────────────────────────────
export const markAsRead = async (req, res) => {
  try {
    const delivery = await NotificationDelivery.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { isRead: true, readAt: new Date() },
      { returnDocument: "after" }
    );
    if (!delivery) return res.status(404).json({ message: "Notification not found" });
    _pushCount(req.user._id);
    res.json({ delivery });
  } catch (err) {
    res.status(500).json({ message: "Failed to mark as read" });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/notifications/:id/unread
// ─────────────────────────────────────────────────────────────────────────────
export const markAsUnread = async (req, res) => {
  try {
    const delivery = await NotificationDelivery.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { isRead: false, readAt: null },
      { returnDocument: "after" }
    );
    if (!delivery) return res.status(404).json({ message: "Notification not found" });
    _pushCount(req.user._id);
    res.json({ delivery });
  } catch (err) {
    res.status(500).json({ message: "Failed to mark as unread" });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/notifications/read-all
// ─────────────────────────────────────────────────────────────────────────────
export const markAllAsRead = async (req, res) => {
  try {
    await NotificationDelivery.updateMany(
      { userId: req.user._id, isRead: false, dismissed: false },
      { isRead: true, readAt: new Date() }
    );
    _pushCount(req.user._id);
    res.json({ message: "All marked as read" });
  } catch (err) {
    res.status(500).json({ message: "Failed to mark all as read" });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/notifications/:id  (soft-delete)
// ─────────────────────────────────────────────────────────────────────────────
export const dismissNotification = async (req, res) => {
  try {
    const delivery = await NotificationDelivery.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { dismissed: true, dismissedAt: new Date(), isRead: true, readAt: new Date() },
      { returnDocument: "after" }
    );
    if (!delivery) return res.status(404).json({ message: "Notification not found" });
    _pushCount(req.user._id);
    res.json({ message: "Notification dismissed" });
  } catch (err) {
    res.status(500).json({ message: "Failed to dismiss" });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/notifications/clear-all
// ─────────────────────────────────────────────────────────────────────────────
export const clearAllNotifications = async (req, res) => {
  try {
    await NotificationDelivery.updateMany(
      { userId: req.user._id },
      { dismissed: true, dismissedAt: new Date() }
    );
    _pushCount(req.user._id);
    res.json({ message: "All notifications cleared" });
  } catch (err) {
    res.status(500).json({ message: "Failed to clear all" });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/notifications/bulk
// ─────────────────────────────────────────────────────────────────────────────
export const bulkAction = async (req, res) => {
  try {
    const { deliveryIds, action } = req.body;
    if (!Array.isArray(deliveryIds) || !deliveryIds.length)
      return res.status(400).json({ message: "deliveryIds required" });

    const filter = { _id: { $in: deliveryIds }, userId: req.user._id };
    let update = {};
    if (action === "read")    update = { isRead: true,  readAt: new Date() };
    if (action === "unread")  update = { isRead: false, readAt: null };
    if (action === "dismiss") update = { dismissed: true, dismissedAt: new Date(), isRead: true };

    await NotificationDelivery.updateMany(filter, update);
    _pushCount(req.user._id);
    res.json({ message: `Bulk ${action} applied` });
  } catch (err) {
    res.status(500).json({ message: "Bulk action failed" });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN routes
// ─────────────────────────────────────────────────────────────────────────────
export const adminSendNotification = async (req, res) => {
  try {
    const {
      titleKey, messageKey,
      titleParams = {}, messageParams = {},
      type, recipientType,
      specificRecipients = [],
      actionUrl, scheduledAt,
    } = req.body;

    if (!titleKey || !messageKey || !type || !recipientType)
      return res.status(400).json({ message: "titleKey, messageKey, type, and recipientType are required" });

    const notif = await createNotification({
      titleKey, messageKey, titleParams, messageParams,
      type: type || "announcement",
      recipientType,
      specificRecipients,
      actionUrl:   actionUrl || null,
      senderId:    req.user._id,
      scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
    });

    res.status(201).json({ message: "Notification sent", notification: notif });
  } catch (err) {
    console.error("adminSendNotification:", err);
    res.status(500).json({ message: "Failed to send notification" });
  }
};

export const adminUpdateNotification = async (req, res) => {
  try {
    const notif = await Notification.findById(req.params.id);
    if (!notif) return res.status(404).json({ message: "Notification not found" });
    if (notif.status === "sent")
      return res.status(400).json({ message: "Cannot edit an already-sent notification" });

    const allowed = [
      "titleKey", "messageKey", "titleParams", "messageParams",
      "type", "recipientType", "specificRecipients", "actionUrl", "scheduledAt",
    ];
    allowed.forEach((k) => { if (req.body[k] !== undefined) notif[k] = req.body[k]; });
    await notif.save();
    res.json({ notification: notif });
  } catch (err) {
    res.status(500).json({ message: "Failed to update notification" });
  }
};

export const adminGetAllNotifications = async (req, res) => {
  try {
    const { page = 1, limit = 30, type, recipientType, status, search } = req.query;
    const skip   = (Number(page) - 1) * Number(limit);
    const filter = {};

    if (type          && type !== "all")          filter.type          = type;
    if (recipientType && recipientType !== "all") filter.recipientType = recipientType;
    if (status        && status !== "all")        filter.status        = status;
    if (search?.trim()) {
      const r = new RegExp(search.trim(), "i");
      filter.$or = [
        { titleKey:       r },
        { messageKey:     r },
        { titleResolved:  r },
        { messageResolved: r },
      ];
    }

    const [notifications, total] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)).lean(),
      Notification.countDocuments(filter),
    ]);

    const notifIds = notifications.map((n) => n._id);
    const stats    = await NotificationDelivery.aggregate([
      { $match: { notificationId: { $in: notifIds } } },
      { $group: { _id: "$notificationId", total: { $sum: 1 }, readCount: { $sum: { $cond: ["$isRead", 1, 0] } } } },
    ]);
    const statsMap = {};
    stats.forEach((s) => { statsMap[s._id.toString()] = s; });

    const enriched = notifications.map((n) => ({
      ...n,
      // Ensure resolved text is always present for admin UI
      title:   n.titleResolved   || n.titleKey,
      message: n.messageResolved || n.messageKey,
      deliveryStats: statsMap[n._id.toString()] || { total: 0, readCount: 0 },
    }));

    res.json({
      notifications: enriched,
      pagination: { page: Number(page), limit: Number(limit), total, totalPages: Math.ceil(total / Number(limit)) },
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch notifications" });
  }
};

export const adminDeleteNotification = async (req, res) => {
  try {
    await Promise.all([
      Notification.findByIdAndDelete(req.params.id),
      NotificationDelivery.deleteMany({ notificationId: req.params.id }),
    ]);
    res.json({ message: "Notification deleted" });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete" });
  }
};