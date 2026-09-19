import mongoose from "mongoose";

const examLaunchTokenSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "Exam", required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model("ExamLaunchToken", examLaunchTokenSchema);
