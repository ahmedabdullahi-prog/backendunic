import mongoose from "mongoose";

const MemberSchema = new mongoose.Schema(
  {
    user:     { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    role:     { type: String, enum: ["student", "class_rep", "teacher", "admin"], default: "student" },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const GroupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },

    // What kind of academic group this is. Determines which ref fields are set.
    type: {
      type: String,
      enum: ["faculty", "department", "semester", "course"],
      required: true,
    },

    facultyId:    { type: mongoose.Schema.Types.ObjectId, ref: "Faculty", default: null },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: "Department", default: null },
    semester:     { type: Number, default: null },
    courseId:     { type: mongoose.Schema.Types.ObjectId, ref: "Course", default: null },

    teacherId:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    description: { type: String, trim: true, default: "" },
    banner:      { type: String, default: null },

    // Academic groups are never invite-only — membership is derived from enrollment.
    visibility: { type: String, enum: ["public", "archived"], default: "public" },

    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: "Conversation", default: null },

    members: { type: [MemberSchema], default: [] },
  },
  { timestamps: true }
);

// A group is uniquely identified by its type + the combination of refs that apply to it.
// e.g. two "course" groups can't share the same courseId, but a "semester" group only
// needs departmentId + semester to be unique.
GroupSchema.index(
  { type: 1, facultyId: 1, departmentId: 1, semester: 1, courseId: 1 },
  { unique: true }
);
GroupSchema.index({ "members.user": 1 });

export default mongoose.model("SemesterGroup", GroupSchema);