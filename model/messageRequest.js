import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Implements "STUDENT MESSAGE REQUESTS" from the spec.
 * Students cannot write directly to Message — every student submission lands here first
 * and only becomes a Message document once a group_admin approves it (see
 * MessageRequestController.approveRequest, which creates the Message atomically).
 */

const messageRequestSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: "User", required: true },

    text: { type: String, required: true },
    attachments: { type: Array, default: [] },

    status: {
      type: String,
      enum: ["pending", "under_review", "approved", "rejected"],
      default: "pending",
      index: true,
    },

    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewNote: { type: String, default: "" }, // rejection reason shown to the student
    reviewedAt: { type: Date, default: null },

    resultingMessageId: { type: Schema.Types.ObjectId, ref: "Message", default: null },
  },
  { timestamps: true }
);

messageRequestSchema.index({ groupId: 1, status: 1, createdAt: -1 });

export default mongoose.model("MessageRequest", messageRequestSchema);