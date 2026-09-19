import mongoose from "mongoose";

const gradingLogSchema = new mongoose.Schema(
  {
    submissionId: { type: mongoose.Schema.Types.ObjectId, ref: "Submission", required: true, index: true },
    examId:       { type: mongoose.Schema.Types.ObjectId, ref: "Exam",       required: true },
    studentId:    { type: mongoose.Schema.Types.ObjectId, ref: "User",       required: true },
    teacherId:    { type: mongoose.Schema.Types.ObjectId, ref: "Teacher",    default: null },

    action: {
      type: String,
      enum: [
        "opened",          // teacher opened submission
        "score_changed",   // teacher changed a score
        "feedback_added",  // teacher added feedback
        "note_added",      // teacher added private note
        "ai_used",         // teacher requested AI assist
        "ai_feedback_generated", // student AI feedback generated
        "draft_saved",     // teacher saved a draft
        "finalized",       // teacher submitted final grades
        "published",       // teacher published result to student
        "appeal_submitted",// student submitted appeal
        "appeal_resolved", // teacher resolved appeal
        "rerun_code",      // teacher re-ran student code
      ],
      required: true,
    },

    questionId: { type: mongoose.Schema.Types.ObjectId, default: null },
    before:     { type: mongoose.Schema.Types.Mixed, default: null }, // previous value
    after:      { type: mongoose.Schema.Types.Mixed, default: null }, // new value
    note:       { type: String, default: "" },
    timestamp:  { type: Date, default: Date.now },
  },
  { timestamps: false } // timestamp field is managed manually
);

gradingLogSchema.index({ submissionId: 1, timestamp: -1 });
gradingLogSchema.index({ examId: 1, timestamp: -1 });
gradingLogSchema.index({ teacherId: 1, timestamp: -1 });

export default mongoose.model("GradingLog", gradingLogSchema);
