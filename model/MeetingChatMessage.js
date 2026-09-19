import mongoose from "mongoose";

const MeetingChatMessageSchema = new mongoose.Schema(
  {
    meeting:  { type: mongoose.Schema.Types.ObjectId, ref: "Meeting", required: true, index: true },
    sender:   { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    message:  { type: String, required: true, trim: true, maxlength: 4000 },
    type:     { type: String, enum: ["text", "emoji", "code"], default: "text" },
  },
  { timestamps: true }
);

MeetingChatMessageSchema.index({ meeting: 1, createdAt: -1 });

export default mongoose.model("MeetingChatMessage", MeetingChatMessageSchema);
