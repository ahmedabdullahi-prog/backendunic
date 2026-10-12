import crypto from "node:crypto";
import mongoose from "mongoose";
import AuditLog from "../model/AuditLog.js";
import Exam from "../model/Exam.js";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import Submission from "../model/Submission.js";
import User from "../model/User.js";
import { authService } from "../services/auth.service.js";
import {
  assertExamCurrentlyEnterable,
  assertStudentEnrolledInExam,
} from "../services/examEligibility.service.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import { setAuthCookies } from "../utils/cookies.js";

const TICKET_AUDIENCE = "examguard";
const TICKET_ACTION = "redeem-and-start";
const TICKET_TTL_MS = 60 * 1000;
const TERMINAL_SUBMISSION_STATUSES = new Set([
  "submitted",
  "auto-graded",
  "manual-review",
  "graded",
  "published",
]);

const failClosedForUnsupportedSecurity = (exam) => {
  if (exam.security?.sebRequired) {
    throw new AppError("This exam must be opened using Safe Exam Browser.", 428);
  }
  if (exam.security?.microphoneRequired) {
    throw new AppError(
      "This exam requires microphone monitoring, which ExamGuard does not support yet.",
      428,
    );
  }
  if (exam.security?.browserLock) {
    throw new AppError(
      "This exam requires a managed browser lock, which is not available in ExamGuard.",
      428,
    );
  }
};

const studentSafeExamSecurity = (security = {}) => ({
  cameraRequired: Boolean(security.cameraRequired),
  microphoneRequired: Boolean(security.microphoneRequired),
  fullscreenRequired: Boolean(security.fullscreenRequired),
  browserLock: Boolean(security.browserLock),
  disableCopy: Boolean(security.disableCopy),
  disablePaste: Boolean(security.disablePaste),
  disableRightClick: Boolean(security.disableRightClick),
  detectTabSwitch: Boolean(security.detectTabSwitch),
  autoSubmit: Boolean(security.autoSubmit),
  recordViolations: security.recordViolations !== false,
});

async function loadEligibleExam(examId, user, now = new Date()) {
  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid exam id.", 400);
  }

  const exam = await Exam.findById(examId)
    .select("+sebConfigKey")
    .populate({ path: "classId", select: "students status" });
  if (!exam) throw new AppError("Exam not found.", 404);

  failClosedForUnsupportedSecurity(exam);
  await assertExamCurrentlyEnterable(exam, now);
  await assertStudentEnrolledInExam(user, exam);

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

export const createExamGuardLaunchTicket = catchAsync(async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (
    req.body &&
    (typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length > 0)
  ) {
    throw new AppError("Launch ticket issue does not accept a request body.", 400);
  }
  const { exam, submission } = await loadEligibleExam(
    req.params.examId,
    req.user,
  );
  const ticket = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TICKET_TTL_MS);
  const tokenHash = crypto.createHash("sha256").update(ticket).digest("hex");

  await ExamLaunchToken.create({
    token: tokenHash,
    purpose: "examguard",
    audience: TICKET_AUDIENCE,
    action: TICKET_ACTION,
    examId: exam._id,
    studentId: req.user._id,
    expiresAt,
    usedAt: null,
  });

  await AuditLog.create({
    userId: req.user._id,
    action: "examguard_launch_ticket_issued",
    details: {
      examId: String(exam._id),
      expiresAt,
    },
    performedBy: req.user._id,
  });

  res.set("Cache-Control", "no-store");
  return res.status(201).json({
    success: true,
    data: {
      ticket,
      expiresAt,
      exam: {
        id: String(exam._id),
        title: exam.title,
        instructions: exam.instructions || "",
        timeLimit: exam.timeLimit,
        availableUntil: exam.availableUntil,
        sessionEndsAt: submission?.sessionEndsAt || null,
        security: studentSafeExamSecurity(exam.security),
      },
    },
  });
});

export const redeemExamGuardLaunchTicket = catchAsync(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const input = req.body;
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    typeof input.ticket !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.ticket)
  ) {
    throw new AppError("Launch ticket is invalid or expired.", 410);
  }

  const now = new Date();
  const tokenHash = crypto.createHash("sha256").update(input.ticket).digest("hex");
  const launchRecord = await ExamLaunchToken.findOneAndUpdate(
    {
      token: tokenHash,
      purpose: "examguard",
      audience: TICKET_AUDIENCE,
      action: TICKET_ACTION,
      usedAt: null,
      expiresAt: { $gt: now },
    },
    { $set: { usedAt: now } },
    { new: true, runValidators: true },
  );

  if (!launchRecord) {
    await AuditLog.create({
      action: "examguard_launch_ticket_rejected",
      details: { reason: "invalid-expired-or-redeemed" },
    });
    throw new AppError("Launch ticket is invalid or expired.", 410);
  }

  let user
  let exam
  let submission
  try {
    user = await User.findById(launchRecord.studentId);
    if (!user || user.status !== "active" || user.role !== "student") {
      throw new AppError("Student account is unavailable.", 403);
    }

    ({ exam, submission } = await loadEligibleExam(
      launchRecord.examId,
      user,
      now,
    ));
  } catch (error) {
    await AuditLog.create({
      userId: launchRecord.studentId,
      action: "examguard_launch_ticket_rejected",
      details: { reason: "eligibility-check-failed", examId: String(launchRecord.examId) },
      performedBy: launchRecord.studentId,
    });
    throw error;
  }

  await AuditLog.create({
    userId: user._id,
    action: "examguard_launch_ticket_claimed",
    details: {
      examId: String(exam._id),
      launchTicketId: String(launchRecord._id),
    },
    performedBy: user._id,
  });

  const device = {
    deviceId: null,
    userAgent: req.headers["user-agent"] || "ExamGuard",
  };
  let issuedSession
  try {
    issuedSession = await authService.createDesktopSession(
      user._id,
      device,
      req.ip || req.socket?.remoteAddress,
    );
  } catch (error) {
    await AuditLog.create({
      userId: user._id,
      action: "examguard_launch_session_failed",
      details: { reason: "session-creation-failed", examId: String(exam._id) },
      performedBy: user._id,
    });
    throw error;
  }

  res.set("Cache-Control", "no-store");
  setAuthCookies(res, issuedSession.accessToken, issuedSession.refreshToken, req);
  return res.status(200).json({
    success: true,
    data: {
      user: {
        id: String(issuedSession.user.id || issuedSession.user._id),
        name: issuedSession.user.name,
        fullName: issuedSession.user.fullName || issuedSession.user.name,
        email: issuedSession.user.email,
        role: "student",
      },
      exam: {
        id: String(exam._id),
        title: exam.title,
        instructions: exam.instructions || "",
        timeLimit: exam.timeLimit,
        availableUntil: exam.availableUntil,
        sessionEndsAt: submission?.sessionEndsAt || null,
        security: studentSafeExamSecurity(exam.security),
      },
    },
  });
});
