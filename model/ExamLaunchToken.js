import mongoose from "mongoose";

const examLaunchTokenSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
    purpose: {
      type: String,
      enum: ["legacy", "seb", "useb", "examguard"],
      default: "legacy",
      index: true,
    },
    audience: { type: String, default: null },
    action: { type: String, default: null },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "Exam", required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

examLaunchTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("ExamLaunchToken", examLaunchTokenSchema);
