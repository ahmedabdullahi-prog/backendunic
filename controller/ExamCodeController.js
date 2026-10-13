import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";
import {
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
} from "../services/examEligibility.service.js";
import { runCode, SUPPORTED_LANGUAGES } from "../services/CodeRunnerService.js";
import { isAzureSessionsConfigured, runPythonInAzureSession } from "../services/AzureSessionsService.js";
import { isRemoteExecutionConfigured, runCodeRemotely } from "../services/ExecutionClientService.js";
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
    .populate({ path: "classId", select: "status" });
  if (!exam) throw new AppError("Exam not found.", 404);
  if (exam.security?.microphoneRequired) {
    throw new AppError("This exam requires microphone monitoring, which ExamGuard does not support yet.", 428);
  }
  if (exam.security?.browserLock) {
    throw new AppError("This exam requires a managed browser lock, which ExamGuard does not support.", 428);
  }

  assertSebIfRequired(exam, req);
  await assertExamCurrentlyEnterable(exam);
  await assertStudentCanAccessExam(req.user, exam);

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

  let result;

  // 1. Python in Azure Dynamic Sessions pool (if configured)
  if (language === "python" && isAzureSessionsConfigured()) {
    try {
      const sessionIdentifier = `${req.user._id}-${examId}-${questionId}`;
      result = await runPythonInAzureSession(sessionIdentifier, code);
    } catch (azureErr) {
      console.error("[ExamCodeController] Azure Sessions failed, attempting fallback:", azureErr.message);
      if (!isRemoteExecutionConfigured() && process.env.ENABLE_DOCKER_SANDBOX !== "true") {
        throw new AppError("Code execution service is temporarily unavailable. Please try again later.", 503);
      }
    }
  }

  // 2. Multi-language Remote Execution Bridge (if configured)
  if (!result && isRemoteExecutionConfigured()) {
    const remote = await runCodeRemotely(language, code, stdin);
    if (remote.statusCode === 503) {
      throw new AppError(
        remote.result?.output || "Code execution service is temporarily unavailable. Please try again later.",
        503,
      );
    }
    if (remote.statusCode !== 200) {
      throw new AppError(
        remote.result?.output || "Code execution service rejected the request.",
        remote.statusCode || 503,
      );
    }
    result = remote.result;
  }

  // 3. Local Docker sandbox fallback
  if (!result) {
    if (process.env.ENABLE_DOCKER_SANDBOX === "false" && !process.env.DOCKER_HOST && !process.env.DOCKER_SOCKET_PATH) {
      throw new AppError(
        "Code execution service is not configured or available in this environment. Please try again later.",
        503,
      );
    }
    try {
      result = await runCode(language, code, stdin);
    } catch (err) {
      if (
        err.statusCode === 503 ||
        err.code === "ENOENT" ||
        err.code === "ECONNREFUSED" ||
        err.code === "EACCES" ||
        err.message?.includes("connect ENOENT") ||
        err.message?.includes("connect ECONNREFUSED") ||
        err.message?.includes("Docker daemon not connected")
      ) {
        throw new AppError(
          "Code execution service is temporarily unavailable. Please try again later.",
          503,
        );
      }
      throw err;
    }
  }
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
