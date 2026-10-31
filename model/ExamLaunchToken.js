import mongoose from "mongoose";

const examLaunchTokenSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
    purpose: {
      type: String,
      enum: ["legacy", "seb", "useb", "browser"],
      default: "legacy",
      index: true,
    },
    audience: { type: String, default: null },
    action: { type: String, default: null },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "Exam", required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    submissionId: { type: mongoose.Schema.Types.ObjectId, ref: "Submission", default: null, index: true },
    sebConfigKey: { type: String, select: false, default: null },
    sebConfig: { type: String, select: false, default: null },
    sebConfigSalt: { type: String, select: false, default: null },
    sebStartUrl: { type: String, select: false, default: null },
    sebQuitUrl: { type: String, select: false, default: null },
    sebSessionTokenHash: { type: String, select: false, default: null, index: true },
    launchExpiresAt: { type: Date, default: null, index: true },
    connectedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

examLaunchTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("ExamLaunchToken", examLaunchTokenSchema);
