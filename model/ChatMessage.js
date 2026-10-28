import mongoose from "mongoose";

const ChatMessageSchema = new mongoose.Schema(
  {
    conversation: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      "Conversation",
      required: true,
      index:    true,
    },
    sender: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      "User",
      required: true,
    },
    text: {
      type:      String,
      default:   "",
      trim:      true,
      maxlength: 4000,
    },
    attachments: [{
      name: { type: String, required: true, maxlength: 255 },
      mimeType: { type: String, required: true, maxlength: 120 },
      size: { type: Number, required: true, min: 1 },
      publicId: { type: String, required: true },
      resourceType: { type: String, enum: ["image", "video", "raw"], required: true },
      format: { type: String, required: true, maxlength: 16 },
    }],
    idempotencyKey: {
      type: String,
      trim: true,
      maxlength: 128,
    },
    readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true }
);

ChatMessageSchema.index({ conversation: 1, createdAt: -1 });
ChatMessageSchema.index(
  { conversation: 1, sender: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

export default mongoose.model("ChatMessage", ChatMessageSchema);
