import mongoose from "mongoose";

const gradeAppealSchema = new mongoose.Schema(
  {
    submissionId: { type: mongoose.Schema.Types.ObjectId, ref: "Submission", required: true, index: true },
    examId:       { type: mongoose.Schema.Types.ObjectId, ref: "Exam",       required: true },
    studentId:    { type: mongoose.Schema.Types.ObjectId, ref: "User",       required: true },
    questionId:   { type: mongoose.Schema.Types.ObjectId, default: null }, // null = whole submission appeal

    reason: { type: String, required: true, trim: true },

    status: {
      type: String,
      enum: ["pending", "accepted", "rejected", "modified"],
      default: "pending",
    },

    teacherNote:    { type: String, default: "" },
    modifiedScore:  { type: Number, default: null }, // if status = "modified"

    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Teacher", default: null },
  },
  { timestamps: true }
);

gradeAppealSchema.index({ examId: 1, status: 1 });
gradeAppealSchema.index({ studentId: 1, status: 1 });

export default mongoose.model("GradeAppeal", gradeAppealSchema);
