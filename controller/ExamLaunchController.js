import crypto from "node:crypto";
import mongoose from "mongoose";
import AuditLog from "../model/AuditLog.js";
import Exam from "../model/Exam.js";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import Submission from "../model/Submission.js";
import {
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
} from "../services/examEligibility.service.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import { buildSebPlist, createSebSettings, getSebConfigKey } from "../utils/Sebconfig.js";
import { getFrontendUrl } from "../utils/getFrontendUrl.js";

const TOKEN_AUDIENCE = "unicores-web";
const TOKEN_ACTION = "redeem-and-start";
const TOKEN_TTL_MS = 60 * 1000;
const SEB_LAUNCH_TTL_MS = 20 * 60 * 1000;
const TERMINAL_SUBMISSION_STATUSES = new Set([
  "submitted",
  "auto-graded",
  "manual-review",
  "graded",
  "published",
]);

const studentSafeExamSecurity = (security = {}) => ({
  cameraRequired: Boolean(security.cameraRequired),
  microphoneRequired: Boolean(security.microphoneRequired),
  fullscreenRequired: Boolean(security.fullscreenRequired),
  browserLock: Boolean(security.browserLock),
  sebRequired: Boolean(security.sebRequired),
  disableCopy: Boolean(security.disableCopy),
  disablePaste: Boolean(security.disablePaste),
  disableRightClick: Boolean(security.disableRightClick),
  detectTabSwitch: Boolean(security.detectTabSwitch),
  autoSubmit: Boolean(security.autoSubmit),
  recordViolations: security.recordViolations !== false,
});

async function loadEligibleExam(examId, user, now = new Date(), allowSeb = false) {
  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid exam id.", 400);
  }
  if (!user || user.role !== "student" || user.status !== "active") {
    throw new AppError("An active student account is required for this exam.", 403);
  }

  const exam = await Exam.findById(examId)
    .select("-questions")
    .populate({ path: "classId", select: "status" });
  if (!exam) throw new AppError("Exam not found.", 404);
  if (exam.security?.browserLock) {
    throw new AppError("This exam requires a managed browser lock that is not supported in a standard browser.", 428);
  }
  if (exam.security?.sebRequired && !allowSeb) {
    throw new AppError("This exam must be opened using Safe Exam Browser.", 428);
  }

  await assertExamCurrentlyEnterable(exam, now);
  await assertStudentCanAccessExam(user, exam);

  const submission = await Submission.findOne({
    examId: exam._id,
    studentId: user._id,
  });
  if (submission && TERMINAL_SUBMISSION_STATUSES.has(submission.status)) {
    throw new AppError("You have already submitted this exam.", 403);
  }
  if (
    submission?.status === "in-progress" &&
    submission.sessionEndsAt &&
    new Date(submission.sessionEndsAt) <= now
  ) {
    throw new AppError("This exam attempt has expired.", 410);
  }

  return { exam, submission };
}

export const downloadStudentSebConfig = catchAsync(async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (
    !req.body ||
    typeof req.body !== "object" ||
    Array.isArray(req.body) ||
    Object.keys(req.body).length !== 1 ||
    typeof req.body.token !== "string" ||
    !req.body.token.trim()
  ) {
    throw new AppError("Enter the exam access token to download its Safe Exam Browser configuration.", 400);
  }

  const { exam } = await loadEligibleExam(req.params.examId, req.user, new Date(), true);
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam does not require Safe Exam Browser.", 400);
  }
  if (req.body.token.trim().toUpperCase() !== exam.token) {
    throw new AppError("The exam access token is invalid.", 403);
  }

  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Math.max(
    Date.now() + SEB_LAUNCH_TTL_MS,
    new Date(exam.availableUntil).getTime() + exam.timeLimit * 60 * 1000,
  ));
  const startUrl = `${getFrontendUrl(req)}/exam-session/${exam._id}?sebLaunchToken=${encodeURIComponent(token)}`;
  const settings = createSebSettings(startUrl);
  const configKey = getSebConfigKey(settings);

  await ExamLaunchToken.create({
    token: crypto.createHash("sha256").update(token).digest("hex"),
    purpose: "seb",
    audience: TOKEN_AUDIENCE,
    action: TOKEN_ACTION,
    examId: exam._id,
    studentId: req.user._id,
    sebConfigKey: configKey,
    expiresAt,
    usedAt: null,
  });

  await AuditLog.create({
    userId: req.user._id,
    action: "seb_exam_config_issued",
    details: { examId: String(exam._id), expiresAt },
    performedBy: req.user._id,
  });

  res.setHeader("Content-Type", "application/x-safeexambrowser-config");
  res.setHeader("Content-Disposition", `attachment; filename="exam-${exam._id}.seb"`);
  return res.send(buildSebPlist(startUrl, settings.examKeySalt));
});

export const redeemSebLaunchToken = catchAsync(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const token = req.body?.token;
  if (
    !req.body ||
    typeof req.body !== "object" ||
    Array.isArray(req.body) ||
    Object.keys(req.body).length !== 1 ||
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    throw new AppError("Safe Exam Browser launch token is invalid or expired.", 410);
  }

  const now = new Date();
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const issued = await ExamLaunchToken.findOne({
    token: tokenHash,
    purpose: "seb",
    audience: TOKEN_AUDIENCE,
    action: TOKEN_ACTION,
    studentId: req.user._id,
    usedAt: null,
    expiresAt: { $gt: now },
  }).select("examId");
  if (!issued) {
    throw new AppError("Safe Exam Browser launch token is invalid, expired, or already used.", 410);
  }

  const { exam } = await loadEligibleExam(issued.examId, req.user, now, true);
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam no longer requires Safe Exam Browser.", 403);
  }

  const launchRecord = await ExamLaunchToken.findOneAndUpdate(
    {
      _id: issued._id,
      studentId: req.user._id,
      usedAt: null,
      expiresAt: { $gt: now },
    },
    { $set: { usedAt: now } },
    { returnDocument: "after", runValidators: true },
  );
  if (!launchRecord) {
    throw new AppError("Safe Exam Browser launch token is invalid, expired, or already used.", 410);
  }

  await AuditLog.create({
    userId: req.user._id,
    action: "seb_exam_launch_token_redeemed",
    details: { examId: String(exam._id), launchTokenId: String(launchRecord._id) },
    performedBy: req.user._id,
  });

  return res.status(200).json({
    success: true,
    data: { examId: String(exam._id) },
  });
});

export const createBrowserExamLaunchToken = catchAsync(async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (
    req.body &&
    (typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).some((key) => key !== "token"))
  ) {
    throw new AppError("The exam access token is invalid.", 400);
  }
  const accessToken = req.body?.token;
  if (typeof accessToken !== "string" || !accessToken.trim()) {
    throw new AppError("Enter the exam access token to continue.", 400);
  }

  const { exam, submission } = await loadEligibleExam(req.params.examId, req.user);
  if (accessToken.trim().toUpperCase() !== exam.token) {
    throw new AppError("The exam access token is invalid.", 403);
  }
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  await ExamLaunchToken.create({
    token: tokenHash,
    purpose: "browser",
    audience: TOKEN_AUDIENCE,
    action: TOKEN_ACTION,
    examId: exam._id,
    studentId: req.user._id,
    expiresAt,
    usedAt: null,
  });

  await AuditLog.create({
    userId: req.user._id,
    action: "browser_exam_launch_token_issued",
    details: { examId: String(exam._id), expiresAt },
    performedBy: req.user._id,
  });

  return res.status(201).json({
    success: true,
    data: {
      token,
      expiresAt,
      exam: {
        id: String(exam._id),
        title: exam.title,
        sessionEndsAt: submission?.sessionEndsAt || null,
        security: studentSafeExamSecurity(exam.security),
      },
    },
  });
});

export const redeemBrowserExamLaunchToken = catchAsync(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const input = req.body;
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    typeof input.token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.token)
  ) {
    throw new AppError("Launch token is invalid or expired.", 410);
  }
  if (!req.user || req.user.role !== "student" || req.user.status !== "active") {
    throw new AppError("An active student account is required for this exam.", 403);
  }

  const now = new Date();
  const tokenHash = crypto.createHash("sha256").update(input.token).digest("hex");
  const launchRecord = await ExamLaunchToken.findOneAndUpdate(
    {
      token: tokenHash,
      purpose: "browser",
      audience: TOKEN_AUDIENCE,
      action: TOKEN_ACTION,
      studentId: req.user._id,
      usedAt: null,
      expiresAt: { $gt: now },
    },
    { $set: { usedAt: now } },
    { returnDocument: "after", runValidators: true },
  );

  if (!launchRecord) {
    await AuditLog.create({
      userId: req.user._id,
      action: "browser_exam_launch_token_rejected",
      details: { reason: "invalid-expired-replayed-or-wrong-student" },
      performedBy: req.user._id,
    });
    throw new AppError("Launch token is invalid, expired, or already used.", 410);
  }

  let exam;
  let submission;
  try {
    ({ exam, submission } = await loadEligibleExam(
      launchRecord.examId,
      req.user,
      now,
    ));
  } catch (error) {
    await AuditLog.create({
      userId: req.user._id,
      action: "browser_exam_launch_token_rejected",
      details: {
        reason: "eligibility-check-failed",
        examId: String(launchRecord.examId),
      },
      performedBy: req.user._id,
    });
    throw error;
  }

  await AuditLog.create({
    userId: req.user._id,
    action: "browser_exam_launch_token_redeemed",
    details: {
      examId: String(exam._id),
      launchTokenId: String(launchRecord._id),
      attemptStatus: submission?.status || null,
    },
    performedBy: req.user._id,
  });

  return res.status(200).json({
    success: true,
    data: {
      examId: String(exam._id),
      attemptStatus: submission?.status || null,
      sessionEndsAt: submission?.sessionEndsAt || null,
    },
  });
});
