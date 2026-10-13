// backend/model/Exam.js — full file.
import mongoose from "mongoose";

// ─── Validation command sub-schema (Terminal Lab auto-grading tasks) ────────
const validationCommandSchema = new mongoose.Schema(
  {
    command:        { type: String, required: true },   // e.g. "ls /home/student/projects"
    expectedOutput: { type: String, default: "" },       // partial match; empty = any output = pass
    points:         { type: Number, default: 1 },
    description:    { type: String, default: "" },       // shown to student in task panel
  },
  { _id: false }
);

// ─── Question sub-schema ─────────────────────────────────────────────────────
const questionSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ["mcq", "multi_select", "truefalse", "short_answer", "essay", "lab", "os_windows", "os_linux", "design_lab", "networking_lab"],
    required: true,
  },
  question: { type: String, required: true }, // question text / requirements
  options:  { type: [String], default: undefined },
  answer:   { type: mongoose.Schema.Types.Mixed },
  marks:    { type: Number, required: true, default: 1 },

  // Set when this question was pulled in via the Question Bank picker, so we
  // can trace it back to its bank origin (e.g. for "used in N exams" counts).
  sourceQuestionId: { type: mongoose.Schema.Types.ObjectId, ref: "QuestionBank" },

  // ─── Shared image field ────────────────────────────────────────────────
  // Used by: "lab" (problem/diagram image), "design_lab" (reference design
  // image), and "os_linux" (task/instructions image). One image per question.
  image: { type: String, default: "" },

  // Design lab (type === "design_lab")
  designResources: { type: [String], default: [] },
  designColors:    { type: [String], default: [] },
  designTemplates: { type: [String], default: [] },

  // Code lab (type === "lab")
  environment:      { type: String, enum: ["vscode", "terminal", "windows_emu", "linux_terminal", "figma_or_html", "cisco_packet_tracer"], default: "vscode" },
  starterCode:      { type: mongoose.Schema.Types.Mixed, default: {} }, // { [language]: code }
  allowedLanguages: { type: [String], default: ["javascript"] },
  testCases: [
    {
      input:          { type: String, default: "" },
      expectedOutput: { type: String, default: "" },
      hidden:         { type: Boolean, default: false },
      _id: false,
    },
  ],
  sqlSchema: { type: String, default: "" },

  // Essay
  wordLimit: { type: Number, default: 500 },

  // Terminal lab (type === "os_linux")
  setupScript:        { type: String, default: "" },          // bash script run before student starts
  validationCommands: { type: [validationCommandSchema], default: [] }, // auto-grading tasks
});

// ─────────────────────────────────────────────────────────────────────────────
// Status lifecycle (see EXAM_STATUS_LIFECYCLE.md for the full diagram + rules):
//
//   draft → published → scheduled → active ⇄ paused → expired → grading
//   → graded → results_published → archived
//
// "scheduled" / "active" / "expired" are TIME-DERIVED once an exam is
// published — application code (examLifecycle.service.js) recomputes them
// from availableFrom/availableUntil rather than trusting whatever was last
// written. "grading" / "graded" are DERIVED FROM SUBMISSION PROGRESS once the
// window closes. "paused", "results_published", and "archived" are always
// explicit teacher actions and are never overwritten by the time/grading
// sync — only another explicit teacher action moves an exam out of them.
// ─────────────────────────────────────────────────────────────────────────────
const EXAM_STATUSES = [
  "draft",
  "published",
  "scheduled",
  "active",
  "paused",
  "expired",
  "grading",
  "graded",
  "results_published",
  "archived",
];

// ─── Exam schema ─────────────────────────────────────────────────────────────
const examSchema = new mongoose.Schema(
  {
    title:     { type: String, required: true, trim: true },
    instructions: { type: String, default: "", trim: true, maxlength: 10000 },
    classId:   { type: mongoose.Schema.Types.ObjectId, ref: "Class",   required: true },
    teacherId: { type: mongoose.Schema.Types.ObjectId, ref: "Teacher", required: true },
    token:     { type: String, required: true, unique: true, uppercase: true, trim: true },

    // Availability window + per-student time limit (see spec):
    //   studentDeadline = min(studentStart + timeLimit, availableUntil)
    availableFrom:  { type: Date,   required: true }, // when the exam becomes enterable
    availableUntil: { type: Date,   required: true }, // hard close — no student may continue past this
    timeLimit:      { type: Number, required: true }, // minutes — per-student timer, starts on entry

    questions: [questionSchema],

    security: {
      fullscreenRequired: { type: Boolean, default: true },
      cameraRequired:     { type: Boolean, default: false },
      microphoneRequired: { type: Boolean, default: false },
      browserLock:        { type: Boolean, default: false },

      // NEW — when true, every student-facing exam endpoint (validate token,
      // start session, autosave, log-cheating, submit) requires the request
      // to carry proof it originated from Safe Exam Browser. See
      // backend/utils/sebCheck.js for the enforcement logic and
      // downloadSebConfig() below for how the teacher distributes the
      // matching .seb configuration file.
      sebRequired:        { type: Boolean, default: false },

      disableCopy:        { type: Boolean, default: true },
      disablePaste:       { type: Boolean, default: true },
      disableRightClick:  { type: Boolean, default: true },
      detectTabSwitch:    { type: Boolean, default: true },
      autoSubmit:         { type: Boolean, default: true },
      shuffleQuestions:   { type: Boolean, default: false },
      shuffleAnswers:     { type: Boolean, default: false },
      recordViolations:   { type: Boolean, default: true },
    },

    // Per-exam secret baked into the .seb config file's `examKeySalt`. Used
    // to verify the X-SafeExamBrowser-ConfigKeyHash header on every request
    // when security.sebRequired is true. Excluded from normal queries
    // (`select: false`) — callers that need it must explicitly
    // `.select("+sebConfigKey")`.
    sebConfigKey: { type: String, select: false },

    status: { type: String, enum: EXAM_STATUSES, default: "draft" },

    // Audit trail for each manual/derived stage transition — lets the
    // teacher UI show "Published 2 days ago", "Paused by you at 10:03", etc.,
    // and gives you a debugging trail if a status ever looks wrong again.
    publishedAt:        { type: Date },
    pausedAt:           { type: Date },
    resumedAt:          { type: Date },
    expiredAt:          { type: Date },
    gradingStartedAt:   { type: Date },
    gradedAt:           { type: Date },
    resultsPublishedAt: { type: Date },
    archivedAt:         { type: Date },
  },
  { timestamps: true }
);

examSchema.index({ classId: 1, status: 1 });
examSchema.index({ classId: 1, availableFrom: 1 });
examSchema.index({ teacherId: 1 });
examSchema.index({ status: 1 });

examSchema.statics.STATUSES = EXAM_STATUSES;

export default mongoose.model("Exam", examSchema);