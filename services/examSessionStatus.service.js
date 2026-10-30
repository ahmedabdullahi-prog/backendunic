import mongoose from "mongoose";
import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";
import { assertExamCurrentlyEnterable, assertStudentCanAccessExam } from "./examEligibility.service.js";
import { finalizeExpiredSubmission } from "./examDeadline.service.js";
import { assertSebIfRequired } from "../utils/sebCheck.js";
import { AppError } from "../utils/AppError.js";

export async function getStudentExamSessionStatus({ examId, user, request, now = new Date() }) {
  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid exam id.", 400);
  }

  const exam = await Exam.findById(examId)
    .select("-sebConfigKey")
    .populate({ path: "classId", select: "status" });
  if (!exam) throw new AppError("Exam not found.", 404);

  await assertSebIfRequired(exam, request);
  await assertStudentCanAccessExam(user, exam);

  let submission = await Submission.findOne({ examId, studentId: user._id });
  if (!submission) {
    await assertExamCurrentlyEnterable(exam, now);
    return {
      examId: String(exam._id),
      status: "not-started",
      sessionEndsAt: null,
      submittedAt: null,
      answerRevision: 0,
      serverTime: now.toISOString(),
    };
  }

  if (
    submission.status === "in-progress" &&
    submission.sessionEndsAt &&
    new Date(submission.sessionEndsAt) <= now
  ) {
    await finalizeExpiredSubmission({
      exam,
      submissionId: submission._id,
      examId,
      studentId: user._id,
      now: () => now,
    });
    submission = await Submission.findOne({ examId, studentId: user._id });
  }

  if (submission?.status === "in-progress") {
    await assertExamCurrentlyEnterable(exam, now);
  }

  if (!submission) throw new AppError("Exam session state could not be loaded.", 503);

  return {
    examId: String(exam._id),
    status: submission.status,
    sessionEndsAt: submission.sessionEndsAt?.toISOString?.() || null,
    submittedAt: submission.submittedAt?.toISOString?.() || null,
    answerRevision: Number.isSafeInteger(submission.answerRevision)
      ? submission.answerRevision
      : 0,
    serverTime: now.toISOString(),
  };
}
