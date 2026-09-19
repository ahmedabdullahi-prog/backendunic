// server/model/Notification.js
// ─────────────────────────────────────────────────────────────────────────────
// Added: titleResolved, messageResolved
//   These store the pre-rendered English text at creation time so the
//   frontend always has a readable fallback, even when the client's i18n
//   translation file doesn't contain the matching key.
// ─────────────────────────────────────────────────────────────────────────────
import mongoose from "mongoose";

const NotificationSchema = new mongoose.Schema(
  {
    // ── i18n key fields ───────────────────────────────────────────────────────
    titleKey: { type: String, required: true, trim: true },
    messageKey: { type: String, required: true, trim: true },

    titleParams: { type: mongoose.Schema.Types.Mixed, default: {} },
    messageParams: { type: mongoose.Schema.Types.Mixed, default: {} },

    // ── Pre-resolved English text (NEW) ──────────────────────────────────────
    // Populated at creation time by notificationService resolveTemplate().
    // Used as authoritative display text when the i18n key walk fails.
    titleResolved: { type: String, default: "" },
    messageResolved: { type: String, default: "" },

    // ── Category ──────────────────────────────────────────────────────────────
    type: {
      type: String,
      enum: [
        "user_created",
        "reservation_created",
        "reservation_reminder_15",
        "reservation_reminder_10",
        "reservation_cancelled",
        "reservation_approved",
        "reservation_rejected",
        "reservation_expired",
        "reservation_noshow",
        "reservation_start_warning",
        "checkin_success",
        "book_due_soon",
        "book_overdue",
        "book_returned",
        "book_borrowed",
        "book_extended",
        "book_lost",
        "student_verified",
        "announcement",
        "community_post",
        "message_request_received",
        "message_request_pending",
        "message_request_approved",
        "message_request_rejected",
        "reservation_extended",
        "system",
        "warning",
      ],
      required: true,
    },

    // ── Targeting ─────────────────────────────────────────────────────────────
    recipientType: {
      type: String,
      enum: ["user", "admin", "both", "all", "specific_users"],
      default: "user",
    },
    specificRecipients: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

    // ── Sender ────────────────────────────────────────────────────────────────
    senderId: { type: mongoose.Schema.Types.Mixed, default: "system" },

    // ── Deep link ─────────────────────────────────────────────────────────────
    actionUrl: { type: String, default: null },

    // ── Scheduling ────────────────────────────────────────────────────────────
    scheduledAt: { type: Date, default: null },
    sentAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ["draft", "scheduled", "sent", "failed"],
      default: "sent",
    },

    // ── Aggregated delivery stats (denormalised for performance) ──────────────
    deliveryStats: {
      total: { type: Number, default: 0 },
      readCount: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

NotificationSchema.index({ type: 1, createdAt: -1 });
NotificationSchema.index({ status: 1, scheduledAt: 1 });
NotificationSchema.index({ senderId: 1, createdAt: -1 });

export default mongoose.model("Notification", NotificationSchema);