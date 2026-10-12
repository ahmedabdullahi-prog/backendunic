import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";
import { assertExamCurrentlyEnterable, assertStudentEnrolledInExam } from "../services/examEligibility.service.js";
import { runCode, SUPPORTED_LANGUAGES } from "../services/CodeRunnerService.js";
import { assertSebIfRequired } from "../utils/sebCheck.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";

export const runStudentExamCode = catchAsync(async (req, res) => {
  const { examId, questionId } = req.params;
  const { language, code, stdin = "" } = req.body || {};

  if (typeof code !== "string" || typeof language !== "string" || typeof stdin !== "string") {
    throw new AppError("A language, code response, and optional text input are required.", 400);
  }
  if (code.length === 0 || code.length > 50_000 || stdin.length > 20_000) {
    throw new AppError("The code or input exceeds the allowed size.", 413);
  }

  const exam = await Exam.findById(examId)
    .select("+sebConfigKey")
    .populate({ path: "classId", select: "students status" });
  if (!exam) throw new AppError("Exam not found.", 404);
  if (exam.security?.microphoneRequired) {
    throw new AppError("This exam requires microphone monitoring, which ExamGuard does not support yet.", 428);
  }
  if (exam.security?.browserLock) {
    throw new AppError("This exam requires a managed browser lock, which ExamGuard does not support.", 428);
  }

  assertSebIfRequired(exam, req);
  await assertExamCurrentlyEnterable(exam);
  await assertStudentEnrolledInExam(req.user, exam);

  const submission = await Submission.findOne({ examId, studentId: req.user._id });
  if (!submission || submission.status !== "in-progress") {
    throw new AppError("Start an eligible exam attempt before running code.", 403);
  }
  if (!submission.sessionEndsAt || new Date(submission.sessionEndsAt) <= new Date()) {
    throw new AppError("The exam deadline has passed.", 410);
  }

  const question = exam.questions.id(questionId);
  if (!question || question.type !== "lab") {
    throw new AppError("Code execution is available only for coding questions in this exam.", 403);
  }
  if (
    !SUPPORTED_LANGUAGES.includes(language) ||
    !Array.isArray(question.allowedLanguages) ||
    !question.allowedLanguages.includes(language)
  ) {
    throw new AppError("This programming language is not enabled for this question.", 403);
  }

  const result = await runCode(language, code, stdin);
  return res.status(200).json({
    status: "success",
    data: {
      ok: Boolean(result.ok),
      output: typeof result.output === "string" ? result.output.slice(0, 20_000) : "",
      exitCode: Number.isInteger(result.exitCode) ? result.exitCode : -1,
      executionTime: Number.isFinite(result.executionTime) ? result.executionTime : null,
      timedOut: Boolean(result.timedOut),
    },
  });
});
