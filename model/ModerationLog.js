import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Implements the SECURITY requirement: "Log every administrative action. Record who, what,
 * when, IP, device, action." Written by logModerationAction() in services/notificationService.js
 * sibling helper (see middleware/groupPermissions.js -> logAction) on every mutating admin call.
 * Append-only — never updated or deleted from the app layer.
 */

const moderationLogSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    action: {
      type: String,
      required: true,
      enum: [
        "grant_announcement_permission",
        "revoke_announcement_permission",
        "add_group_admin",
        "remove_group_admin",
        "mute_member",
        "unmute_member",
        "suspend_member",
        "unsuspend_member",
        "ban_member",
        "unban_member",
        "remove_member",
        "approve_request",
        "reject_request",
        "send_announcement",
        "pin_announcement",
        "edit_announcement",
        "delete_announcement",
        "update_group_settings",
        "broadcast_notification",
      ],
    },
    targetUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    details: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String },
    device: { type: String },
  },
  { timestamps: true }
);

moderationLogSchema.index({ groupId: 1, createdAt: -1 });

export default mongoose.model("ModerationLog", moderationLogSchema);