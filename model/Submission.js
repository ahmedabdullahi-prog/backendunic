import mongoose from "mongoose";

// ─── Per-criterion rubric score ───────────────────────────────────────────────
const rubricScoreSchema = new mongoose.Schema(
  {
    criterionName: { type: String },
    pointsEarned:  { type: Number, default: 0 },
  },
  { _id: false }
);

// ─── Per-answer schema ────────────────────────────────────────────────────────
const answerSchema = new mongoose.Schema({
  questionId: { type: mongoose.Schema.Types.ObjectId, required: true },
  type: {
    type: String,
    enum: ["mcq", "multi_select", "truefalse", "short_answer", "essay",
           "fill_blank", "matching", "ordering", "numerical",
           "lab", "os_windows", "os_linux", "design_lab", "networking_lab",
           "sql", "programming", "html_css_js", "react_project",
           "labhtml", "ui_design", "file_upload"],
    required: true,
  },

  answer:     { type: mongoose.Schema.Types.Mixed }, // student's raw answer
  designSnapshot: { type: mongoose.Schema.Types.Mixed, default: undefined },
  codeOutput: { type: String, default: "" },          // stdout from code execution
  fileUrls:   { type: [String], default: [] },        // uploaded file paths

  // ── Auto-grading (computed once at submit, never overwritten) ─────────────
  autoScore: { type: Number, default: 0 },

  // ── Manual grading (teacher controlled) ───────────────────────────────────
  manualScore:     { type: Number, default: null },
  finalScore:      { type: Number, default: 0 },      // resolved = manualScore ?? autoScore
  teacherFeedback: { type: String, default: "" },
  privateNotes:    { type: String, default: "" },      // teacher-only, never shown to student
  rubricScores:    { type: [rubricScoreSchema], default: [] },

  // ── AI content ─────────────────────────────────────────────────────────────
  aiFeedback:    { type: String, default: "" },  // student-facing explanation after publish
  aiSuggestions: { type: mongoose.Schema.Types.Mixed, default: null }, // raw AI suggestions for teacher

  // ── Grading meta ───────────────────────────────────────────────────────────
  gradedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Teacher", default: null },
  gradedAt: { type: Date, default: null },
});

// ─── Submission schema ────────────────────────────────────────────────────────
const submissionSchema = new mongoose.Schema(
  {
    examId:    { type: mongoose.Schema.Types.ObjectId, ref: "Exam", required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    sebConfigKey: { type: String, select: false, default: null },
    sebLaunchTokenId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ExamLaunchToken",
      select: false,
      default: null,
    },

    answers: [answerSchema],
    questionOrder: {
      type: [mongoose.Schema.Types.ObjectId],
      default: undefined,
    },

    // ── Score summary ─────────────────────────────────────────────────────────
    totalAutoScore:   { type: Number, default: 0 },
    totalManualScore: { type: Number, default: null },
    totalScore:       { type: Number, default: 0 },  // final published score
    totalMaxMarks:    { type: Number, default: 0 },

    // ── Workflow status ───────────────────────────────────────────────────────
    status: {
      type: String,
      enum: ["in-progress", "submitted", "auto-graded", "manual-review", "graded", "published"],
      default: "in-progress",
    },

    // ── Result visibility ─────────────────────────────────────────────────────
    resultsVisible:   { type: Boolean, default: false },
    publishedAt:      { type: Date, default: null },
    publishedBy:      { type: mongoose.Schema.Types.ObjectId, ref: "Teacher", default: null },

    // ── Flags & integrity ─────────────────────────────────────────────────────
    similarity:   { type: Number, default: 0 },    // 0-100 plagiarism score
    needsReview:  { type: Boolean, default: false },
    flags:        { type: [String], default: [] }, // ["late_submission","high_similarity","violations"]

    // ── Grading draft ─────────────────────────────────────────────────────────
    gradingDraftSavedAt: { type: Date, default: null },

    // ── Timing ────────────────────────────────────────────────────────────────
    startedAt:     { type: Date, default: Date.now },
    sessionEndsAt: { type: Date, required: true },
    submittedAt:   { type: Date, default: null },
    answerRevision: { type: Number, default: 0, min: 0 },

    // ── Security logs ─────────────────────────────────────────────────────────
    cheatingLogs: [
      {
        action:    { type: String },
        timestamp: { type: Date, default: Date.now },
      },
    ],

    // ── Device-presence proctoring (media content is not retained) ──────────
    proctoring: {
      cameraOk:       { type: Boolean, default: false },
      microphoneOk:   { type: Boolean, default: false },
      lastHeartbeat:  { type: Date, default: null },
    },

    // ── Exit/Fault tracking (3 strikes = exam ends) ───────────────────────────
    faultCount: { type: Number, default: 0 }, // number of times student exited
    maxFaults: { type: Number, default: 3 },  // max allowed exits before auto-submit
    faultLog: [ // history of each exit event
      {
        timestamp: { type: Date, default: Date.now },
        reason: { type: String, default: "window_blur" }, // window_blur, tab_hidden, manual_exit
        lastAnswerId: { type: String, default: null }, // which question was they on
      },
    ],
    autoSubmittedDueToFaults: { type: Boolean, default: false }, // true if exam auto-ended by fault limit
  },
  { timestamps: true }
);

submissionSchema.index({ examId: 1, studentId: 1 }, { unique: true });
submissionSchema.index({ studentId: 1, examId: 1 });
submissionSchema.index({ examId: 1, status: 1 });
submissionSchema.index({ examId: 1, createdAt: -1 });
submissionSchema.index({ examId: 1, resultsVisible: 1 });
submissionSchema.index({ examId: 1, needsReview: 1 });

export default mongoose.model("Submission", submissionSchema);
