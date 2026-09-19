import mongoose from "mongoose";

const criterionSchema = new mongoose.Schema(
  {
    name:        { type: String, required: true, trim: true },
    description: { type: String, default: "" },
    maxPoints:   { type: Number, required: true, min: 0 },
    weight:      { type: Number, default: 1 }, // relative weight for partial credit
  },
  { _id: false }
);

const rubricSchema = new mongoose.Schema(
  {
    teacherId:    { type: mongoose.Schema.Types.ObjectId, ref: "Teacher", required: true, index: true },
    name:         { type: String, required: true, trim: true },
    description:  { type: String, default: "" },
    questionType: {
      type: String,
      enum: [
        "essay", "programming", "html_css_js", "react_project",
        "ui_design", "sql", "file_upload", "short_answer", "general",
      ],
      default: "general",
    },
    criteria:   { type: [criterionSchema], default: [] },
    isTemplate: { type: Boolean, default: false }, // teacher-created reusable templates
    totalPoints: {
      type: Number,
      default: function () {
        return this.criteria.reduce((s, c) => s + c.maxPoints, 0);
      },
    },
  },
  { timestamps: true }
);

rubricSchema.pre("save", function (next) {
  this.totalPoints = this.criteria.reduce((s, c) => s + c.maxPoints, 0);
  next();
});

export default mongoose.model("Rubric", rubricSchema);
