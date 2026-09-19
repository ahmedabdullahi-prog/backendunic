import mongoose from "mongoose";

const universityStudentSchema = new mongoose.Schema(
  {
    registryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Registry",
      required: true,
      unique: true,
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    advisor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Teacher",
    },

    gpa: {
      type: Number,
      default: 0,
    },

    totalCredits: {
      type: Number,
      default: 0,
    },

    classes: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Class",
      },
    ],

    enrolledCourses: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Course",
      },
    ],
  },
  { timestamps: true }
);

export default mongoose.model(
  "UniversityStudent",
  universityStudentSchema
);