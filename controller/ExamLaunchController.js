import crypto from "crypto";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import Exam from "../model/Exam.js";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import { setAuthCookies } from "../utils/cookies.js";
import { tokenService } from "../services/token.service.js";
import Registration from "../model/User.js";

const generateLaunchToken = () => crypto.randomBytes(32).toString("hex");

const getFrontendUrl = (req) => {
  if (process.env.FRONTEND_URL) return process.env.FRONTEND_URL.replace(/\/+$/, "");
  const host = req.get("host") || "";
  if (process.env.NODE_ENV !== "production" && /^(localhost|127\.0\.0\.1)(:3000)?$/.test(host)) {
    return "http://localhost:5173";
  }
  return process.env.NODE_ENV === "production" ? "https://www.unicores.tech" : `${req.protocol}://${host}`;
};

export const createExamLaunchToken = catchAsync(async (req, res) => {
  const studentId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findById(examId);
  if (!exam) {
    throw new AppError("Exam not found", 404);
  }
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam does not require Safe Exam Browser.", 400);
  }

  const token = generateLaunchToken();
  const expiresAt = new Date(Date.now() + 2 * 60 * 1000); // 2 minutes

  await ExamLaunchToken.create({
    token,
    examId: exam._id,
    studentId,
    expiresAt,
  });

  res.status(200).json({ status: "success", data: { launchToken: token } });
});

export const redeemExamLaunchToken = catchAsync(async (req, res) => {
  const { token } = req.params;
  if (!token) {
    throw new AppError("Launch token is required", 400);
  }

  const launchRecord = await ExamLaunchToken.findOne({ token }).populate("examId").populate("studentId");
  if (!launchRecord) {
    throw new AppError("Invalid or expired launch token", 404);
  }
  if (launchRecord.usedAt) {
    throw new AppError("Launch token has already been used", 403);
  }
  if (launchRecord.expiresAt < new Date()) {
    throw new AppError("Launch token has expired", 403);
  }

  const user = await Registration.findById(launchRecord.studentId._id);
  if (!user) {
    throw new AppError("Student not found", 404);
  }

  const accessToken = tokenService.generateAccessToken({ id: user._id, role: user.role });
  const refreshToken = tokenService.generateRefreshToken({ id: user._id });
  setAuthCookies(res, accessToken, refreshToken);

  launchRecord.usedAt = new Date();
  await launchRecord.save();

  const frontendUrl = getFrontendUrl(req);
  return res.redirect(`${frontendUrl}/exam-portal?token=${launchRecord.examId.token}&autostart=1`);
});
