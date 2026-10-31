import { protect } from "./AuthMiddleware.js";
import { userRepository } from "../repositories/user.js";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import Submission from "../model/Submission.js";
import AppError from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import {
  clearSebSessionCookie,
  hashSebCredential,
  SEB_SESSION_COOKIE,
} from "../utils/sebSession.js";
import {
  logSebDiagnostic,
  SEB_DIAGNOSTIC_BUILD_ID,
} from "../utils/sebCheck.js";

const TOKEN_AUDIENCE = "unicores-web";
const TOKEN_ACTION = "redeem-and-start";

const hasWebsiteCredentials = (req) =>
  /^Bearer\s+\S+$/i.test(req.headers.authorization || "") ||
  Boolean(req.cookies?.accessToken);

export const protectStudentExam = catchAsync(async (req, res, next) => {
  if (process.env.NODE_ENV !== "production" && typeof res.setHeader === "function") {
    res.setHeader("X-UniCORE-SEB-Diagnostic-Build", SEB_DIAGNOSTIC_BUILD_ID);
  }
  const credential = req.cookies?.[SEB_SESSION_COOKIE];
  if (typeof credential !== "string" || !credential) {
    return protect(req, res, next);
  }

  const launchRecord = await ExamLaunchToken.findOne({
    sebSessionTokenHash: hashSebCredential(credential),
    purpose: "seb",
    audience: TOKEN_AUDIENCE,
    action: TOKEN_ACTION,
    usedAt: { $ne: null },
    expiresAt: { $gt: new Date() },
  }).select("+sebConfigKey +sebSessionTokenHash +sebQuitUrl +sebStartUrl");

  if (!launchRecord) {
    logSebDiagnostic({
      stage: "session-binding",
      reason: "INVALID_LAUNCH_TOKEN",
      req,
      expectedConfigKeyCalculated: false,
      attemptBindingResult: "launch-session-cookie-not-found",
    });
    clearSebSessionCookie(res, req);
    if (hasWebsiteCredentials(req)) return protect(req, res, next);
    throw new AppError("The Safe Exam Browser exam session has expired. Request a fresh launch from UniCORE.", 401);
  }

  const targetExamId = req.params.examId || req.body?.examId || req.query?.examId;
  if (targetExamId && String(launchRecord.examId) !== String(targetExamId)) {
    logSebDiagnostic({
      stage: "session-binding",
      reason: "ATTEMPT_SESSION_MISMATCH",
      launchRecord,
      req,
      expectedConfigKeyCalculated: false,
      attemptBindingResult: "exam-id-mismatch",
    });
    throw new AppError("This Safe Exam Browser session is not authorized for this exam.", 403);
  }

  const submission = await Submission.findOne({
    _id: launchRecord.submissionId,
    examId: launchRecord.examId,
    studentId: launchRecord.studentId,
    status: "in-progress",
    sessionEndsAt: { $gt: new Date() },
  }).select("+sebConfigKey +sebLaunchTokenId");

  if (
    !submission ||
    String(submission.sebLaunchTokenId || "") !== String(launchRecord._id) ||
    String(submission.sebConfigKey || "") !== String(launchRecord.sebConfigKey || "")
  ) {
    logSebDiagnostic({
      stage: "session-binding",
      reason: launchRecord.connectedAt
        ? "ATTEMPT_ALREADY_CONNECTED"
        : "ATTEMPT_SESSION_MISMATCH",
      launchRecord,
      req,
      expectedConfigKeyCalculated: false,
      attemptBindingResult: "active-attempt-mismatch",
      activeAttemptFound: Boolean(submission),
    });
    clearSebSessionCookie(res, req);
    throw new AppError("The authorized Safe Exam Browser attempt is no longer active.", 403);
  }

  const user = await userRepository.findById(launchRecord.studentId);
  if (!user || user.role !== "student" || user.status !== "active") {
    clearSebSessionCookie(res, req);
    throw new AppError("An active student account is required for this exam.", 403);
  }

  req.user = user;
  req.sebExamLaunch = launchRecord;
  req.sebExamSubmission = submission;
  next();
});
