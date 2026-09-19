// server/model/NotificationDelivery.js
import mongoose from "mongoose";

// ─────────────────────────────────────────────────────────────────────────────
// NotificationDelivery — one record per (notification × user)
// Tracks per-user read state, delivery confirmation, and dismissal.
// ─────────────────────────────────────────────────────────────────────────────
const NotificationDeliverySchema = new mongoose.Schema(
  {
    notificationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  "Notification",
      required: true,
      index: true,
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  "User",
      required: true,
      index: true,
    },

    // ── Delivery ─────────────────────────────────────────────────────────────
    delivered:   { type: Boolean, default: false },
    deliveredAt: { type: Date,    default: null  },

    // ── Read tracking ─────────────────────────────────────────────────────────
    isRead:  { type: Boolean, default: false, index: true },
    readAt:  { type: Date,    default: null  },

    // ── Dismissed (soft-delete from user's view) ──────────────────────────────
    dismissed:   { type: Boolean, default: false },
    dismissedAt: { type: Date,    default: null  },
  },
  { timestamps: true }
);

// Compound indexes for the two hottest query paths
NotificationDeliverySchema.index({ userId: 1, isRead: 1, createdAt: -1 });
NotificationDeliverySchema.index({ userId: 1, dismissed: 1, createdAt: -1 });
NotificationDeliverySchema.index({ notificationId: 1, userId: 1 }, { unique: true });

export default mongoose.model("NotificationDelivery", NotificationDeliverySchema);