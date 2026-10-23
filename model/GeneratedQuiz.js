import mongoose from "mongoose";

const questionSchema = new mongoose.Schema({
  question: { type: String, required: true },
  options: { type: [String], required: true },
}, { _id: false });

const solutionSchema = new mongoose.Schema({
  correctIndex: { type: Number, required: true },
  explanation: { type: String, required: true },
}, { _id: false });

const generatedQuizSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  questions: { type: [questionSchema], required: true },
  solutions: { type: [solutionSchema], required: true, select: false },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

export default mongoose.model("GeneratedQuiz", generatedQuizSchema);
