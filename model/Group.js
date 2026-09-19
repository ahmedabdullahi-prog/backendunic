import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * ARCHITECTURAL NOTE
 * -------------------
 * The spec removes the "single owner" concept from the old implementation.
 * Instead there are exactly two in-group admin levels (see spec "TWO ADMIN LEVELS"):
 *
 *   - "announcement_admin" (Level 1): can send/pin/edit-own/delete-own announcements only.
 *   - "group_admin"        (Level 2): full control — member management, permissions,
 *                                     moderation, settings, broadcasts, requests.
 *
 * Any number of members can hold either level. There is no single "owner" field anymore —
 * ownership is a permission (group_admin), not a person. System-provisioned groups
 * (university/department/teacher_group) are bootstrapped with managedBy: "system" and get
 * their group_admins assigned by university Administrators, never by students/teachers
 * self-appointing themselves.
 */

const memberSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // Base academic role — informational, NOT used for permission checks.
    role: { type: String, enum: ["student", "teacher", "admin"], required: true },
    // In-group permission level. null = ordinary member (cannot send messages).
    adminLevel: { type: String, enum: [null, "announcement_admin", "group_admin"], default: null },
    // Moderation state, set only by group_admins.
    status: { type: String, enum: ["active", "muted", "suspended", "banned"], default: "active" },
    mutedUntil: { type: Date, default: null },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const groupSchema = new Schema(
  {
    type: {
      type: String,
      enum: ["university", "department", "teacher_group", "course", "class", "semester"],
      required: true,
      index: true,
    },
    name: { type: String, required: true },
    description: { type: String, default: "" },
    purpose: { type: String, default: "" },
    rules: { type: String, default: "" },

    departmentId: { type: Schema.Types.ObjectId, ref: "Department" },
    courseId: { type: Schema.Types.ObjectId, ref: "Course" },
    classId: { type: Schema.Types.ObjectId, ref: "Class" },
    semester: { type: Number },

    // "system" = auto-provisioned (university/department/teacher_group)
    // "teacher" = auto-provisioned per course/class assignment, teacher is bootstrap group_admin
    managedBy: { type: String, enum: ["system", "teacher"], default: "system" },

    members: { type: [memberSchema], default: [] },

    stats: {
      memberCount: { type: Number, default: 0 },
      messageCount: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

groupSchema.index({ "members.user": 1 });
groupSchema.index({ type: 1, departmentId: 1, courseId: 1, classId: 1, semester: 1 });

groupSchema.methods.findMember = function (userId) {
  return this.members.find((m) => m.user.toString() === userId.toString());
};

export default mongoose.model("Group", groupSchema);