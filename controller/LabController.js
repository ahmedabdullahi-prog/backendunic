// backend/controllers/LabController.js
// Handles terminal sessions backed by real Docker containers, PLUS real
// one-shot code execution and real isolated SQL for the Coding Lab.
//
// Routes (unchanged from your existing router, aside from /code/run's body):
//   POST /api/labs/terminal/start
//   POST /api/labs/terminal/exec
//   POST /api/labs/terminal/stop
//   POST /api/labs/terminal/validate
//   GET  /api/labs/sessions            (admin only)
//   POST /api/labs/code/run            (now REAL execution — see below)

import { v4 as uuidv4 } from "uuid";
import mongoose from "mongoose";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";
import {
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
} from "../services/examEligibility.service.js";
import {
  acquireSession,
  execCommand,
  execCommandWithStatus,
  stopSession,
  validateTasks,
  getActiveSessions,
  getSessionMetadata,
} from "../services/DockerService.js";
import { runCode, SUPPORTED_LANGUAGES } from "../services/CodeRunnerService.js";
import { isRemoteExecutionConfigured, runCodeRemotely } from "../services/ExecutionClientService.js";
import { isAzureSessionsConfigured, runPythonInAzureSession } from "../services/AzureSessionsService.js";
import { runQuery } from "../services/SqlLabService.js";

async function assertActiveExamAttempt(user, examId, questionId) {
  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid exam id.", 400);
  }
  const exam = await Exam.findById(examId)
    .populate({ path: "classId", select: "status" });
  if (!exam) throw new AppError("Exam not found.", 404);
  await assertExamCurrentlyEnterable(exam);
  await assertStudentCanAccessExam(user, exam);

  const submission = await Submission.findOne({
    examId,
    studentId: user._id,
    status: "in-progress",
  }).select("sessionEndsAt").lean();
  if (!submission) {
    throw new AppError("Start an eligible exam attempt before using the Linux lab.", 403);
  }
  if (!submission.sessionEndsAt || new Date(submission.sessionEndsAt) <= new Date()) {
    throw new AppError("The exam deadline has passed.", 410);
  }

  if (questionId) {
    const question = exam.questions.id(questionId);
    if (!question || question.type !== "os_linux") {
      throw new AppError("This exam question does not provide a Linux lab.", 403);
    }
    return { exam, question };
  }
  return { exam };
}

async function assertOwnedTerminalSession(user, sessionId, questionId) {
  if (typeof sessionId !== "string" || !sessionId) {
    throw new AppError("Terminal session id is required.", 400);
  }
  const metadata = getSessionMetadata(sessionId);
  if (!metadata) {
    throw new AppError("Terminal session expired. Start the lab again.", 410);
  }
  if (metadata.studentId !== String(user._id)) {
    throw new AppError("You do not own this terminal session.", 403);
  }
  return assertActiveExamAttempt(user, metadata.examId, questionId);
}

// ─── POST /api/labs/terminal/start ───────────────────────────────────────────
export const startTerminal = catchAsync(async (req, res) => {
  const studentId = req.user._id;
  const { examId, questionId } = req.body;

  if (!examId) throw new AppError("examId is required", 400);
  if (!questionId) throw new AppError("questionId is required", 400);
  await assertActiveExamAttempt(req.user, examId, questionId);

  // acquireSession pulls from the pre-warmed pool (~0ms) or creates a new
  // container on demand if the pool is exhausted during a burst.
  const sessionId = await acquireSession(studentId, examId);

  res.status(200).json({
    status: "success",
    data: {
      sessionId,
      welcome:
        "Welcome to your Linux exam sandbox.\r\n" +
        "─────────────────────────────────────\r\n" +
        "Starter folders pre-created for you:\r\n" +
        "  ~/projects/python/   ← main.py\r\n" +
        "  ~/projects/web/      ← index.html, style.css\r\n" +
        "  ~/projects/c/        ← main.c\r\n" +
        "  ~/scripts/           ← run.sh\r\n" +
        "  ~/notes/             ← scratch notes\r\n" +
        "─────────────────────────────────────\r\n" +
        "Run JS  : node file.js\r\n" +
        "Run Py  : python3 file.py\r\n" +
        "Compile C: gcc main.c -o app && ./app\r\n" +
        "─────────────────────────────────────\r\n" +
        "Good luck! Type commands below.\r\n",
    },
  });
});

// ─── POST /api/labs/terminal/exec ─────────────────────────────────────────────
export const runTerminalCommand = catchAsync(async (req, res) => {
  const { sessionId, command } = req.body;

  if (typeof command !== "string" || !command) throw new AppError("command is required", 400);
  if (command.length > 20_000) throw new AppError("Command exceeds the maximum allowed size.", 413);
  await assertOwnedTerminalSession(req.user, sessionId);

  const special = command.trim();
  if (special === "clear" || special === "cls") {
    return res.status(200).json({ status: "success", data: { output: "", clear: true } });
  }

  try {
    const result = await execCommandWithStatus(sessionId, command);
    res.status(200).json({
      status: "success",
      data: { ...result, output: result.output || "", clear: false },
    });
  } catch (err) {
    if (err.message === "Session not found") throw new AppError("Terminal session expired. Please refresh.", 410);
    throw new AppError(err.message, 500);
  }
});

// ─── POST /api/labs/terminal/stop ─────────────────────────────────────────────
export const stopTerminal = catchAsync(async (req, res) => {
  const { sessionId } = req.body;
  const metadata = getSessionMetadata(sessionId);
  if (!metadata) throw new AppError("Terminal session expired.", 410);
  if (metadata.studentId !== String(req.user._id)) {
    throw new AppError("You do not own this terminal session.", 403);
  }
  await stopSession(sessionId);

  res.status(200).json({ status: "success", message: "Terminal session ended." });
});

// ─── POST /api/labs/terminal/validate ─────────────────────────────────────────
export const validateLabTasks = catchAsync(async (req, res) => {
  const { sessionId, questionId } = req.body;
  const { question } = await assertOwnedTerminalSession(req.user, sessionId, questionId);
  const validationCommands = question.validationCommands || [];
  if (validationCommands.length === 0) {
    return res.status(200).json({
      status: "success",
      data: { results: [], totalEarned: 0, totalPossible: 0, manualReview: true },
    });
  }

  const result = await validateTasks(sessionId, validationCommands);
  res.status(200).json({ status: "success", data: result });
});

// ─── GET /api/labs/sessions (admin/teacher only) ───────────────────────────
export const listActiveSessions = catchAsync(async (req, res) => {
  const sessions = getActiveSessions();
  const enhancedSessions = await Promise.all(
    sessions.map(async (s) => {
      const submission = await Submission.findOne({ 
        studentId: s.studentId, 
        examId: s.examId 
      }).populate("studentId", "fullName email");
      
      return {
        ...s,
        studentName: submission?.studentId?.fullName,
        studentEmail: submission?.studentId?.email,
        answersCount: submission?.answers?.length || 0,
        cheatingLogs: submission?.cheatingLogs || [],
        status: submission?.status,
      };
    })
  );
  res.status(200).json({ status: "success", data: { sessions: enhancedSessions } });
});

// ─── POST /api/labs/code/run ──────────────────────────────────────────────────
// Body: { language, code, questionId?, schema? }
//
// - language === "sql"  -> runs against the student's own isolated SQLite db
//   (created from `schema`/question.sqlSchema the first time they run a query).
// - everything else     -> runs once inside a fresh, network-less Docker
//   container (see CodeRunnerService.js) and returns captured stdout/stderr.
//
// This REPLACES the old stub that just returned a placeholder string.
export const executeCode = catchAsync(async (req, res) => {
  const { language, code, questionId, schema, stdin = "" } = req.body;
  const studentId = req.user._id;

  if (!language || typeof code !== "string") {
    throw new AppError("language and code are required", 400);
  }

  if (language === "sql") {
    const result = runQuery(studentId, questionId || "default", schema || "", code);
    return res.status(200).json({ status: "success", data: result });
  }

  if (!SUPPORTED_LANGUAGES.includes(language)) {
    throw new AppError(
      `Unsupported language: ${language}. Supported: ${SUPPORTED_LANGUAGES.join(", ")}, sql`,
      400
    );
  }

  try {
    // 1. Python execution via Azure Container Apps Dynamic Sessions pool
    // Dynamic Sessions accepts code but not a separate stdin stream. When a
    // question supplies stdin, route through the execution service that does.
    if (language === "python" && isAzureSessionsConfigured() && !stdin) {
      try {
        // Enforce state isolation: use explicit session ID if requested by caller,
        // otherwise generate a unique per-execution ID (${studentId}-${uuid})
        // to guarantee zero state or variable leakage between student runs.
        const sessionIdentifier = req.body.sessionId
          ? `${studentId}-${req.body.sessionId}`
          : `${studentId}-${uuidv4().slice(0, 8)}`;

        const result = await runPythonInAzureSession(sessionIdentifier, code);
        return res.status(200).json({ status: "success", data: result });
      } catch (azureErr) {
        console.error("[LabController] Azure Sessions failed, attempting fallback:", azureErr.message);
        // Fall back to remote or local sandbox if Azure sessions encountered infrastructure/auth error
      }
    }

    // 2. Multi-language remote execution bridge (if configured)
    if (isRemoteExecutionConfigured()) {
      const { statusCode, result } = await runCodeRemotely(language, code, stdin);
      return res.status(statusCode).json({ status: statusCode === 503 ? "error" : "success", data: result });
    }

    // 3. Local Docker sandbox fallback
    const result = await runCode(language, code, stdin);
    res.status(200).json({ status: "success", data: result });
  } catch (err) {
    if (
      err.statusCode === 503 ||
      err.code === "ENOENT" ||
      err.code === "ECONNREFUSED" ||
      err.code === "EACCES" ||
      err.message?.includes("connect ENOENT") ||
      err.message?.includes("connect ECONNREFUSED") ||
      err.message?.includes("Docker daemon not connected") ||
      err.message?.includes("disabled in this environment")
    ) {
      return res.status(503).json({
        status: "error",
        message: "Code execution service is temporarily unavailable. Please try again later.",
      });
    }
    // Execution failures (bad code, compile errors, etc.) are still a
    // "successful" API call — they come back as ok:false with the error
    // text so the frontend can show it in the console panel, not a 500.
    res.status(200).json({ status: "success", data: { ok: false, stdout: "", stderr: err.message, output: "", exitCode: -1, executionTime: 0 } });
  }
});
