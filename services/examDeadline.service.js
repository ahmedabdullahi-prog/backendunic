import Submission from "../model/Submission.js";
import { autoGradeSubmission } from "./grading.service.js";
import { AppError } from "../utils/AppError.js";
import { invalidateSebSession } from "../utils/sebSession.js";

export async function finalizeExpiredSubmission({
  exam,
  submissionId,
  examId,
  studentId,
  now = () => new Date(),
}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await Submission.findOne({
      _id: submissionId,
      examId,
      studentId,
    }).lean();

    if (!current || current.status !== "in-progress") return current;
    if (!current.sessionEndsAt || new Date(current.sessionEndsAt) > now()) {
      return null;
    }

    const {
      processedAnswers,
      totalAutoScore,
      totalMaxMarks,
      status,
      needsReview,
    } = autoGradeSubmission(exam, current.answers || []);
    const update = {
      answers: processedAnswers,
      totalAutoScore,
      totalScore: totalAutoScore,
      totalMaxMarks,
      status,
      needsReview,
      submittedAt: now(),
    };
    if (exam.security?.recordViolations !== false && current.cheatingLogs?.length >= 3) {
      update.flags = [...new Set([...(current.flags || []), "violations"])];
    }

    const finalized = await Submission.findOneAndUpdate(
      {
        _id: submissionId,
        examId,
        studentId,
        status: "in-progress",
        sessionEndsAt: { $lte: now() },
        updatedAt: current.updatedAt,
      },
      { $set: update },
      { returnDocument: "after", runValidators: true },
    );
    if (finalized) {
      await invalidateSebSession({ examId, studentId, submissionId });
      return finalized;
    }
  }

  throw new AppError("Exam expiry is being finalized. Please retry.", 409);
}
