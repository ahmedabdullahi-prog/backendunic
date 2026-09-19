import mongoose from "mongoose";

const teacherSchema = new mongoose.Schema(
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

    office: String,

    specialization: String,

    qualifications: [String],

    employmentType: {
      type: String,
      enum: ["full_time", "part_time", "visiting"],
      default: "full_time",
    },

    hireDate: Date,

    courses: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Course",
      },
    ],

    classes: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Class",
      },
    ],
  },
  { timestamps: true }
);

export default mongoose.model("Teacher", teacherSchema);