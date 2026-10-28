import mongoose from "mongoose";

const ParticipantSchema = new mongoose.Schema(
  {
    user:     { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    joinedAt: { type: Date, default: Date.now },
    unreadCount: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const ConversationSchema = new mongoose.Schema(
  {
    type:          { type: String, enum: ["private", "group"], required: true, index: true },
    name:          { type: String, trim: true, default: null },
    privateKey:    { type: String, default: null, sparse: true, unique: true },
    semesterTag:   { type: String, trim: true, default: null },
    participants:  { type: [ParticipantSchema], default: [] },
    createdBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    lastMessage:   { type: String, default: "" },
    lastMessageAt: { type: Date, default: null },
  },
  { timestamps: true }
);

ConversationSchema.index({ "participants.user": 1 });
ConversationSchema.index({ lastMessageAt: -1 });

export default mongoose.model("Conversation", ConversationSchema);
