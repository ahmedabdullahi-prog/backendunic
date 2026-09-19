import mongoose from "mongoose";

const DepartmentSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true }, // must match UniversityStudent.department string
    code: { type: String, trim: true, uppercase: true },
  },
  { timestamps: true }
);

export default mongoose.model("Department", DepartmentSchema);