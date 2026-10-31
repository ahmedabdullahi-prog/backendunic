import crypto from "node:crypto";
import mongoose from "mongoose";
import AuditLog from "../model/AuditLog.js";
import Exam from "../model/Exam.js";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import Submission from "../model/Submission.js";
import User from "../model/User.js";
import {
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
} from "../services/examEligibility.service.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import {
  buildSebPlist,
  createSebSettings,
  getSebQuitPassword,
  getSebConfigKey,
  toSebDeepLink,
} from "../utils/Sebconfig.js";
import { getFrontendUrl } from "../utils/getFrontendUrl.js";
import {
  assertSebConfigKey,
  logSebDiagnostic,
} from "../utils/sebCheck.js";
import {
  hashSebCredential,
  setSebSessionCookie,
} from "../utils/sebSession.js";

const TOKEN_AUDIENCE = "unicores-web";
const TOKEN_ACTION = "redeem-and-start";
const TOKEN_TTL_MS = 60 * 1000;
const SEB_HANDOFF_TTL_MS = 2 * 60 * 1000;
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

const logSebLaunch = (details) => console.warn("[SEB launch]", details);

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
  }).select("+sebLaunchTokenId +sebConfigKey");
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

async function findRecoverableSebLaunch(submission, exam, student) {
  if (!submission?.sebLaunchTokenId || submission.status !== "in-progress") return null;
  return ExamLaunchToken.findOne({
    _id: submission.sebLaunchTokenId,
    purpose: "seb",
    examId: exam._id,
    studentId: student._id,
    submissionId: submission._id,
    usedAt: { $ne: null },
  }).select("+sebConfigKey +sebSessionTokenHash");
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

  const { exam, submission } = await loadEligibleExam(req.params.examId, req.user, new Date(), true);
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam does not require Safe Exam Browser.", 400);
  }
  if (req.body.token.trim().toUpperCase() !== exam.token) {
    throw new AppError("The exam access token is invalid.", 403);
  }
  if (submission) {
    const activeLaunch = submission.sebLaunchTokenId
      ? await findRecoverableSebLaunch(submission, exam, req.user)
      : null;
    if (submission.sebLaunchTokenId && (!activeLaunch || activeLaunch.connectedAt)) {
      logSebLaunch({
        stage: "launch-issuance",
        reason: "active-device-conflict",
        examId: String(exam._id),
        studentId: String(req.user._id),
        attemptId: String(submission._id),
        connected: Boolean(activeLaunch?.connectedAt),
      });
      throw new AppError(
        "This exam attempt is already active in Safe Exam Browser and cannot be moved to another device.",
        409,
      );
    }

    logSebLaunch({
      stage: "launch-issuance",
      reason: activeLaunch
        ? "recovering-unconnected-attempt"
        : "recovering-unbound-attempt",
      examId: String(exam._id),
      studentId: String(req.user._id),
      attemptId: String(submission._id),
    });
  }

  const token = crypto.randomBytes(32).toString("base64url");
  const now = new Date();
  const launchExpiresAt = new Date(now.getTime() + SEB_HANDOFF_TTL_MS);
  const expiresAt = new Date(
    new Date(exam.availableUntil).getTime() + Number(exam.timeLimit) * 60 * 1000,
  );
  const frontendUrl = getFrontendUrl(req);
  const startUrl = `${frontendUrl}/exam-session/${exam._id}?sebLaunchToken=${encodeURIComponent(token)}`;
  const quitUrl = `${frontendUrl}/exam-session/${exam._id}?sebQuit=${crypto.randomBytes(24).toString("base64url")}`;
  const configUrl = `${frontendUrl}/api/v1/exams/student/${exam._id}/seb-config/${token}`;
  const examKeySalt = crypto.randomBytes(32);
  const configuredOrigins = [process.env.SERVER_URL, process.env.FRONTEND_URL];
  const quitPassword = getSebQuitPassword();
  const settings = createSebSettings(startUrl, examKeySalt, configuredOrigins, quitUrl, quitPassword);
  const configKey = getSebConfigKey(settings);

  await ExamLaunchToken.create({
    token: crypto.createHash("sha256").update(token).digest("hex"),
    purpose: "seb",
    audience: TOKEN_AUDIENCE,
    action: TOKEN_ACTION,
    examId: exam._id,
    studentId: req.user._id,
    sebConfigKey: configKey,
    sebConfigSalt: examKeySalt.toString("base64"),
    sebStartUrl: startUrl,
    sebQuitUrl: quitUrl,
    launchExpiresAt,
    expiresAt,
    usedAt: null,
  });

  console.info("[SEB launch]", {
    stage: "handoff-issuance",
    reason: "issued",
    examId: String(exam._id),
    attemptId: String(submission?._id || ""),
    expiresAt: launchExpiresAt,
  });

  await AuditLog.create({
    userId: req.user._id,
    action: "seb_exam_config_issued",
    details: { examId: String(exam._id), launchExpiresAt },
    performedBy: req.user._id,
  });

  return res.status(201).json({
    success: true,
    data: {
      launchUrl: toSebDeepLink(configUrl),
      expiresAt: launchExpiresAt,
    },
  });
});

export const serveStudentSebConfig = catchAsync(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { examId, launchToken } = req.params;
  if (
    !mongoose.isValidObjectId(examId) ||
    typeof launchToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(launchToken)
  ) {
    throw new AppError("The Safe Exam Browser configuration link is invalid or expired.", 410);
  }

  const now = new Date();
  const launchRecord = await ExamLaunchToken.findOne({
    token: hashSebCredential(launchToken),
    purpose: "seb",
    audience: TOKEN_AUDIENCE,
    action: TOKEN_ACTION,
    examId,
    usedAt: null,
    launchExpiresAt: { $gt: now },
  }).select("+sebConfigKey +sebConfigSalt +sebStartUrl +sebQuitUrl");
  if (!launchRecord) {
    throw new AppError("This Safe Exam Browser configuration link has expired or was already used. Request a fresh launch from UniCORE.", 410);
  }

  const student = await User.findById(launchRecord.studentId);
  const { exam } = await loadEligibleExam(examId, student, now, true);
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam no longer requires Safe Exam Browser.", 403);
  }

  const salt = Buffer.from(launchRecord.sebConfigSalt || "", "base64");
  const quitPassword = getSebQuitPassword();
  const settings = createSebSettings(
    launchRecord.sebStartUrl,
    salt,
    [process.env.SERVER_URL, process.env.FRONTEND_URL],
    launchRecord.sebQuitUrl,
    quitPassword,
  );
  if (!salt.length || getSebConfigKey(settings) !== launchRecord.sebConfigKey) {
    throw new AppError("The Safe Exam Browser configuration could not be verified.", 503);
  }

  res.setHeader("Content-Type", "application/x-safeexambrowser-config");
  res.setHeader("Content-Disposition", `attachment; filename="exam-${exam._id}.seb"`);
  return res.send(buildSebPlist(
    launchRecord.sebStartUrl,
    salt,
    [process.env.SERVER_URL, process.env.FRONTEND_URL],
    launchRecord.sebQuitUrl,
    quitPassword,
  ));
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
  const tokenHash = hashSebCredential(token);
  const issued = await ExamLaunchToken.findOne({
    token: tokenHash,
    purpose: "seb",
    audience: TOKEN_AUDIENCE,
    action: TOKEN_ACTION,
    usedAt: null,
    launchExpiresAt: { $gt: now },
  }).select("+sebConfigKey +sebStartUrl");
  if (!issued) {
    const tokenRecord = await ExamLaunchToken.findOne({
      token: tokenHash,
      purpose: "seb",
      audience: TOKEN_AUDIENCE,
      action: TOKEN_ACTION,
    }).select("examId studentId submissionId usedAt launchExpiresAt");
    const launchTokenStatus = !tokenRecord
      ? "missing"
      : tokenRecord.usedAt
        ? "consumed"
        : tokenRecord.launchExpiresAt && tokenRecord.launchExpiresAt <= now
          ? "expired"
          : "valid";
    logSebDiagnostic({
      stage: "token-validation",
      reason: launchTokenStatus === "expired"
        ? "EXPIRED_LAUNCH_TOKEN"
        : "INVALID_LAUNCH_TOKEN",
      req,
      launchRecord: tokenRecord,
      launchTokenStatus,
      expectedConfigKeyCalculated: false,
    });
    throw new AppError("Safe Exam Browser launch token is invalid, expired, or already used.", 410);
  }

  assertSebConfigKey(issued, req);
  const student = await User.findById(issued.studentId);
  const { exam, submission: existingSubmission } = await loadEligibleExam(
    issued.examId,
    student,
    now,
    true,
  );
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam no longer requires Safe Exam Browser.", 403);
  }
  let priorLaunch = null;
  if (existingSubmission) {
    priorLaunch = existingSubmission.sebLaunchTokenId
      ? await findRecoverableSebLaunch(existingSubmission, exam, student)
      : null;
    if (
      (existingSubmission.sebLaunchTokenId && !priorLaunch) ||
      priorLaunch?.connectedAt
    ) {
      logSebLaunch({
        stage: "attempt-binding",
        reason: "active-device-conflict",
        launchTokenStatus: "valid",
        examId: String(exam._id),
        studentId: String(student._id),
        attemptId: String(existingSubmission._id),
        connected: Boolean(priorLaunch?.connectedAt),
      });
      throw new AppError(
        "This exam attempt is already active in Safe Exam Browser and cannot be opened on another device.",
        409,
      );
    }
  }

  const launchRecord = await ExamLaunchToken.findOneAndUpdate(
    {
      _id: issued._id,
      usedAt: null,
      launchExpiresAt: { $gt: now },
    },
    { $set: { usedAt: now } },
    { returnDocument: "after", runValidators: true },
  ).select("+sebConfigKey +sebStartUrl");
  if (!launchRecord) {
    throw new AppError("Safe Exam Browser launch token is invalid, expired, or already used.", 410);
  }

  const sessionEndsAt = new Date(Math.min(
    now.getTime() + Number(exam.timeLimit) * 60 * 1000,
    new Date(exam.availableUntil).getTime(),
  ));
  const sessionToken = crypto.randomBytes(32).toString("base64url");
  const sessionExpiresAt = new Date(existingSubmission?.sessionEndsAt || sessionEndsAt);
  let submission;
  if (existingSubmission) {
    const activeLaunch = await ExamLaunchToken.findOneAndUpdate(
      {
        _id: launchRecord._id,
        usedAt: { $ne: null },
        submissionId: null,
        sebSessionTokenHash: null,
      },
      {
        $set: {
          submissionId: existingSubmission._id,
          sebSessionTokenHash: hashSebCredential(sessionToken),
          expiresAt: sessionExpiresAt,
        },
      },
      { returnDocument: "after", runValidators: true },
    );
    if (!activeLaunch) {
      throw new AppError("The Safe Exam Browser session could not be securely bound to this attempt.", 503);
    }

    submission = await Submission.findOneAndUpdate(
      {
        _id: existingSubmission._id,
        examId: exam._id,
        studentId: student._id,
        status: "in-progress",
        sessionEndsAt: { $gt: now },
        sebLaunchTokenId: priorLaunch?._id ?? null,
        sebConfigKey: priorLaunch?.sebConfigKey ?? null,
      },
      {
        $set: {
          sebLaunchTokenId: launchRecord._id,
          sebConfigKey: launchRecord.sebConfigKey,
        },
      },
      { returnDocument: "after", runValidators: true },
    ).select("+sebConfigKey +sebLaunchTokenId");
    if (!submission) {
      await ExamLaunchToken.updateOne(
        { _id: launchRecord._id, submissionId: existingSubmission._id },
        { $set: { submissionId: null, sebSessionTokenHash: null, expiresAt: now } },
      );
      logSebLaunch({
        stage: "attempt-binding",
        reason: "recovery-race-lost",
        activeDeviceConflict: true,
        examId: String(exam._id),
        studentId: String(student._id),
        attemptId: String(existingSubmission._id),
      });
      throw new AppError(
        "This exam attempt became active on another device. Continue there or contact your exam supervisor.",
        409,
      );
    }
  } else {
    try {
      submission = await Submission.findOneAndUpdate(
        { examId: exam._id, studentId: student._id },
        {
          $setOnInsert: {
            examId: exam._id,
            studentId: student._id,
            startedAt: now,
            sessionEndsAt,
            status: "in-progress",
            answers: [],
            sebConfigKey: launchRecord.sebConfigKey,
            sebLaunchTokenId: launchRecord._id,
          },
        },
        {
          upsert: true,
          returnDocument: "after",
          setDefaultsOnInsert: true,
          runValidators: true,
        },
      ).select("+sebConfigKey +sebLaunchTokenId");
    } catch (error) {
      if (error?.code !== 11000) throw error;
      submission = await Submission.findOne({
        examId: exam._id,
        studentId: student._id,
      }).select("+sebConfigKey +sebLaunchTokenId");
    }
  }

  if (
    !submission ||
    submission.status !== "in-progress" ||
    String(submission.sebLaunchTokenId || "") !== String(launchRecord._id) ||
    String(submission.sebConfigKey || "") !== String(launchRecord.sebConfigKey)
  ) {
    await ExamLaunchToken.updateOne(
    {
      _id: launchRecord._id,
      submissionId: submission?._id || null,
      sebSessionTokenHash: null,
    },
    { $set: { sebSessionTokenHash: null, expiresAt: now } },
    );
    logSebLaunch({
      stage: "attempt-binding",
      reason: "active-device-conflict",
      activeDeviceConflict: true,
      examId: String(exam._id),
      studentId: String(student._id),
      attemptId: String(submission?._id || existingSubmission?._id || ""),
    });
    throw new AppError(
      "This exam attempt is already active in Safe Exam Browser and cannot be opened on another device.",
      409,
    );
  }

  if (!existingSubmission) {
    const activeLaunch = await ExamLaunchToken.findOneAndUpdate(
      {
        _id: launchRecord._id,
        usedAt: { $ne: null },
        submissionId: null,
        sebSessionTokenHash: null,
      },
      {
        $set: {
          submissionId: submission._id,
          sebSessionTokenHash: hashSebCredential(sessionToken),
          expiresAt: sessionExpiresAt,
        },
      },
      { returnDocument: "after", runValidators: true },
    );
    if (!activeLaunch) {
      await Submission.findOneAndUpdate(
        {
          _id: submission._id,
          examId: exam._id,
          studentId: student._id,
          status: "in-progress",
          sebLaunchTokenId: launchRecord._id,
        },
        { $unset: { sebLaunchTokenId: 1, sebConfigKey: 1 } },
        { returnDocument: "after", runValidators: true },
      );
      throw new AppError("The Safe Exam Browser session could not be securely bound to this attempt.", 503);
    }
  } else if (priorLaunch) {
    await ExamLaunchToken.updateOne(
      { _id: priorLaunch._id, submissionId: submission._id },
      { $set: { sebSessionTokenHash: null, expiresAt: now } },
    );
  }

  setSebSessionCookie(res, sessionToken, sessionExpiresAt, req);

  await AuditLog.create({
    userId: student._id,
    action: "seb_exam_launch_token_redeemed",
    details: {
      examId: String(exam._id),
      launchTokenId: String(launchRecord._id),
      submissionId: String(submission._id),
    },
    performedBy: student._id,
  });

  console.info("[SEB launch]", {
    stage: "handoff-validation",
    reason: "redeemed",
    examId: String(exam._id),
    attemptId: String(submission._id),
  });

  return res.status(200).json({
    success: true,
    data: {
      examId: String(exam._id),
      submissionId: String(submission._id),
      sessionEndsAt: submission.sessionEndsAt,
    },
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

  console.info("[browser exam handoff]", {
    stage: "issuance",
    result: "issued",
    examId: String(exam._id),
    attemptId: String(submission?._id || ""),
    expiresAt,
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

  console.info("[browser exam handoff]", {
    stage: "redemption",
    result: "redeemed",
    examId: String(exam._id),
    attemptId: String(submission?._id || ""),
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
