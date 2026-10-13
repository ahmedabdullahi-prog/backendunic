import mongoose from "mongoose";
import { AppError } from "../utils/AppError.js";

export function normalizeStudentExamAnswers(exam, answers) {
  const seenQuestionIds = new Set();

  return answers.map((answer) => {
    if (
      typeof answer.questionId !== "string" ||
      !mongoose.isValidObjectId(answer.questionId)
    ) {
      throw new AppError("An answer contains an invalid question id.", 400);
    }

    const question = exam.questions.id(answer.questionId);
    if (!question) {
      throw new AppError("An answer references a question outside this exam.", 400);
    }

    const questionId = String(question._id);
    if (seenQuestionIds.has(questionId)) {
      throw new AppError("An answer was supplied more than once for a question.", 400);
    }
    seenQuestionIds.add(questionId);

    if (answer.type !== undefined && answer.type !== question.type) {
      throw new AppError("An answer type does not match its exam question.", 400);
    }
    if (
      answer.codeOutput !== undefined &&
      (typeof answer.codeOutput !== "string" || answer.codeOutput.length > 200_000)
    ) {
      throw new AppError("Code output is invalid or exceeds the allowed size.", 400);
    }

    return {
      questionId: question._id,
      type: question.type,
      answer: answer.answer,
      codeOutput: answer.codeOutput || "",
    };
  });
}
