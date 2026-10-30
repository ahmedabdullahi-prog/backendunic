import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const registrySchema = new mongoose.Schema(
  {
    institutionId: {
      type: String,
      required: true,
      default: "UNISO",
      uppercase: true,
      trim: true,
      index: true,
    },

    universityId: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },

    fullName: {
      type: String,
      required: true,
      trim: true,
    },

    role: {
      type: String,
      enum: ["student", "teacher", "librarian"],
      required: true,
    },

    department: {
      type: String,
      required: true,
    },

    semester: {
      type: Number,
      default: null,
    },

    gender: {
      type: String,
      enum: ["male", "female"],
    },

    status: {
      type: String,
      enum: ["active", "inactive", "graduated"],
      default: "active",
    },

    // Initial university password
    password: {
      type: String,
      required: true,
      select: false,
    },

    isClaimed: {
      type: Boolean,
      default: false,
    },

    claimedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    claimedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

registrySchema.pre("save", async function () {
  if (this.isModified("password")) {
    this.password = await bcrypt.hash(this.password, 12);
  }
});

export default mongoose.model("Registry", registrySchema);