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
      required:  true,
      trim:      true,
      maxlength: 4000,
    },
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
