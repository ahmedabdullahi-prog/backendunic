import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Announcement-style message. No comments, no reactions, no likes — the spec is explicit
 * that this is NOT social media. "seenBy" powers the "Seen by 1,245 students" read-receipt
 * shown in the UI, and doubles as the audit trail for delivery confirmation.
 */

const attachmentSchema = new Schema(
  {
    kind: {
      type: String,
      enum: ["image", "pdf", "word", "zip", "source_code", "voice", "file"],
      required: true,
    },
    url: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: Number },
    mimeType: { type: String },
  },
  { _id: false }
);

const messageSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },

    text: { type: String, default: "" },
    attachments: { type: [attachmentSchema], default: [] },

    // Structured deep links — rendered as distinct chips/buttons in the UI, not plain text.
    meetingLink: { type: String },
    whiteboardLink: { type: String },
    codingLabLink: { type: String },
    examLink: { type: String },

    isPinned: { type: Boolean, default: false },
    isDeleted: { type: Boolean, default: false },
    editedAt: { type: Date },

    // Set when a message originates from an approved student MessageRequest.
    sourceRequestId: { type: Schema.Types.ObjectId, ref: "MessageRequest", default: null },

    seenBy: {
      type: [
        {
          user: { type: Schema.Types.ObjectId, ref: "User" },
          seenAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },

    // Like support
    likedBy: {
      type: [
        {
          user: { type: Schema.Types.ObjectId, ref: "User" },
          likedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

messageSchema.index({ groupId: 1, isPinned: -1, createdAt: -1 });

export default mongoose.model("Message", messageSchema);