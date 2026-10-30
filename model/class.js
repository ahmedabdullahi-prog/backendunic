import mongoose from "mongoose";

const classSchema = new mongoose.Schema(
  {
    classCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },

    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
    },

    teacherId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Teacher",
      required: true,
    },

    semester: {
      type: Number,
      required: true,
    },

    academicYear: {
      type: String,
      required: true,
      example: "2026-2027",
    },

    section: {
      type: String,
      default: "A",
    },

    room: {
      type: String,
      default: "",
    },

    maxStudents: {
      type: Number,
      default: 50,
    },

    students: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "UniversityStudent",
      },
    ],

    schedule: {
      day: {
        type: String,
      },

      startTime: {
        type: String,
      },

      endTime: {
        type: String,
      },
    },

    status: {
      type: String,
      enum: ["active", "completed", "cancelled"],
      default: "active",
    },
  },
  { timestamps: true }
);

classSchema.index({ status: 1 });
classSchema.index({ courseId: 1, semester: 1, academicYear: 1 });

export default mongoose.model("Class", classSchema);