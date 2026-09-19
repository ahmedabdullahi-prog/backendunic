import mongoose from "mongoose";

const FacultySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true }, // e.g. "Faculty of Computing"
    code: { type: String, required: true, trim: true, uppercase: true, unique: true }, // e.g. "FOC"
    description: { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

export default mongoose.model("Faculty", FacultySchema);