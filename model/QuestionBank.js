import mongoose from "mongoose";

const testCaseSchema = new mongoose.Schema(
  {
    input:          { type: String, default: "" },
    expectedOutput: { type: String, default: "" },
    hidden:         { type: Boolean, default: false },
  },
  { _id: false }
);

const questionBankSchema = new mongoose.Schema(
  {
    // ── Ownership ──────────────────────────────────────────────────────────────
    teacherId: { type: mongoose.Schema.Types.ObjectId, ref: "Teacher", required: true, index: true },
    courseId:  { type: mongoose.Schema.Types.ObjectId, ref: "Course",  default: null },
    classId:   { type: mongoose.Schema.Types.ObjectId, ref: "Class",   default: null },

    // ── Core question data ─────────────────────────────────────────────────────
    type: {
      type: String,
      enum: [
        "mcq", "multi_select", "truefalse", "short_answer", "essay",
        "fill_blank", "matching", "ordering", "numerical",
        "sql", "programming", "html_css_js", "react_project",
        "ui_design", "file_upload",
      ],
      required: true,
    },
    question:    { type: String, required: true, trim: true },
    explanation: { type: String, default: "" }, // shown to student after result published

    // ── Answer data ────────────────────────────────────────────────────────────
    options:  { type: [String], default: undefined },   // MCQ / multi-select
    answer:   { type: mongoose.Schema.Types.Mixed },    // String | Boolean | [String] | {key:val}
    marks:    { type: Number, required: true, min: 0.5, default: 1 },

    // ── Classification ─────────────────────────────────────────────────────────
    difficulty: { type: String, enum: ["easy", "medium", "hard"], default: "medium" },
    topic:      { type: String, default: "", trim: true },
    tags:       { type: [String], default: [] },
    programmingLanguage:   { type: String, default: "" },        // for programming questions
    semester:   { type: String, default: "" },

    // ── Lab / programming ──────────────────────────────────────────────────────
    starterCode:      { type: mongoose.Schema.Types.Mixed, default: {} }, // { [lang]: code }
    allowedLanguages: { type: [String], default: ["javascript"] },
    testCases:        { type: [testCaseSchema], default: [] },
    sqlSchema:        { type: String, default: "" },
    sqlExpectedResult:{ type: mongoose.Schema.Types.Mixed },

    // ── Essay ──────────────────────────────────────────────────────────────────
    wordLimit: { type: Number, default: 500 },

    // ── Design ────────────────────────────────────────────────────────────────
    designResources: { type: [String], default: [] },
    designColors:    { type: [String], default: [] },

    // ── Rubric ────────────────────────────────────────────────────────────────
    rubricId: { type: mongoose.Schema.Types.ObjectId, ref: "Rubric", default: null },

    // ── Media ─────────────────────────────────────────────────────────────────
    image: { type: String, default: "" },

    // ── Lifecycle & stats ─────────────────────────────────────────────────────
    usageCount:  { type: Number, default: 0 },
    lastUsedAt:  { type: Date,   default: null },
    isFavorite:  { type: Boolean, default: false },
    isArchived:  { type: Boolean, default: false },
  },
  { timestamps: true }
);

questionBankSchema.index({ teacherId: 1, type: 1 });
questionBankSchema.index({ teacherId: 1, topic: 1 });
questionBankSchema.index({ teacherId: 1, tags: 1 });
questionBankSchema.index({ teacherId: 1, difficulty: 1 });
questionBankSchema.index({ teacherId: 1, isFavorite: 1 });
questionBankSchema.index({ teacherId: 1, isArchived: 1 });
questionBankSchema.index({ question: "text", topic: "text", tags: "text" });

export default mongoose.model("QuestionBank", questionBankSchema);
