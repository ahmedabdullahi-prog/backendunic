import crypto from "crypto";
import mongoose from "mongoose";
import Exam from "../model/Exam.js";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import Submission from "../model/Submission.js";
import User from "../model/User.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import { tokenService } from "../services/token.service.js";
import { setAuthCookies } from "../utils/cookies.js";

const getFrontendUrl = (req) => {
  if (process.env.FRONTEND_URL) return process.env.FRONTEND_URL.replace(/\/+$/, "");
  const host = (req.get("host") || "").split(":")[0];
  if (process.env.NODE_ENV !== "production" && /^(localhost|127\.0\.0\.1)$/i.test(host)) {
    return "http://localhost:5173";
  }
  return process.env.NODE_ENV === "production" ? "https://www.unicores.tech" : `${req.protocol}://${req.get("host")}`;
};

/**
 * Creates a short-lived, one-time launch token for USEB.
 * Called by authenticated student from UniCore Web.
 */
export const createUsebLaunchToken = catchAsync(async (req, res) => {
  const studentId = req.user._id;
  const { examId } = req.body;

  if (!examId) {
    throw new AppError("Exam ID is required", 400);
  }

  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid Exam ID format", 400);
  }

  const exam = await Exam.findById(examId);
  if (!exam) {
    throw new AppError("Exam not found", 404);
  }

  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + 2 * 60 * 1000); // Expiration: 2 minutes

  await ExamLaunchToken.create({
    token: tokenHash,
    purpose: "useb",
    examId: exam._id,
    studentId,
    expiresAt,
  });

  res.status(200).json({
    success: true,
    data: {
      launchToken: rawToken,
      expiresAt,
    },
  });
});

/**
 * Verifies the USEB launch token and activates the exam session.
 * Called by USEB desktop app on startup/deep-link launch.
 */
export const verifyUsebLaunch = catchAsync(async (req, res) => {
  const { token } = req.body;

  if (!token) {
    throw new AppError("Launch token is required", 400);
  }

  // 1. Check that token exists (support both raw token and token hash)
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const launchRecord = await ExamLaunchToken.findOne({
    purpose: { $ne: "examguard" },
    $or: [{ token }, { token: tokenHash }],
  })
    .populate("examId")
    .populate("studentId");

  if (!launchRecord) {
    throw new AppError("Invalid or expired launch token", 404);
  }

  // 2. Check if already consumed
  if (launchRecord.usedAt) {
    throw new AppError("Launch token has already been consumed", 410);
  }

  // 3. Check expiration
  if (launchRecord.expiresAt < new Date()) {
    throw new AppError("Launch token has expired", 410);
  }

  const exam = launchRecord.examId;
  const student = launchRecord.studentId;

  if (!exam) {
    throw new AppError("Associated exam not found", 404);
  }

  if (!student) {
    throw new AppError("Associated student not found", 404);
  }

  // 4. Verify student access & exam session
  let submission = await Submission.findOne({
    examId: exam._id,
    studentId: student._id,
  });

  if (submission && ["auto-graded", "manual-review", "graded", "submitted"].includes(submission.status)) {
    throw new AppError("Exam has already been submitted for this session", 403);
  }

  if (!submission) {
    const timeLimitMinutes = Number(exam.timeLimit) || 60;
    const timeLimitMs = timeLimitMinutes * 60 * 1000;
    const hardLimit = new Date(exam.availableUntil).getTime();
    const startPlusDuration = Date.now() + timeLimitMs;
    const sessionEndsAt = new Date(Math.min(startPlusDuration, hardLimit));

    submission = await Submission.create({
      examId: exam._id,
      studentId: student._id,
      startedAt: new Date(),
      sessionEndsAt,
      status: "in-progress",
      answers: [],
    });
  }

  // 5. Mark launch token as consumed
  launchRecord.usedAt = new Date();
  await launchRecord.save();

  // 6. Generate auth credentials for the USEB session if cookies are set
  let sessionAccessToken = null;
  try {
    sessionAccessToken = tokenService.generateAccessToken({
      id: student._id,
      role: student.role || "student",
    });
    const refreshToken = tokenService.generateRefreshToken({ id: student._id });
    setAuthCookies(res, sessionAccessToken, refreshToken);
  } catch (err) {
    console.error("Cookie generation warning for USEB:", err.message);
  }

  const frontendUrl = getFrontendUrl(req);
  const examUrl = `${frontendUrl}/exam-portal?token=${exam.token}&autostart=1`;

  // 7. Return verified session details
  return res.status(200).json({
    success: true,
    session: {
      id: submission._id.toString(),
      exam: {
        id: exam._id.toString(),
        title: exam.title,
        token: exam.token,
        timeLimit: exam.timeLimit,
        availableFrom: exam.availableFrom,
        availableUntil: exam.availableUntil,
      },
      student: {
        id: student._id.toString(),
        name: student.name || student.fullName || "Student",
        email: student.email || "",
        universityId: student.universityId || "",
      },
      token: token,
      startedAt: submission.startedAt,
      sessionEndsAt: submission.sessionEndsAt,
      status: submission.status,
      sessionAccessToken,
      frontendUrl,
      examUrl,
    },
  });
});
