// backend/routes/examRoutes.js
import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { protectTeacher } from "../middleware/ProtectTeacher.js";
import { protectStudentExam } from "../middleware/StudentExamSessionMiddleware.js";
import gradingRoutes from "./gradingRoutes.js";
import {
  createBrowserExamLaunchToken,
  downloadStudentSebConfig,
  serveStudentSebConfig,
  redeemSebLaunchToken,
  redeemBrowserExamLaunchToken,
} from "../controller/ExamLaunchController.js";
import { runStudentExamCode } from "../controller/ExamCodeController.js";
import {
  getStudentExamDetails,
  getStudentExams,
} from "../controller/StudentExamController.js";
import {
  examLaunchTokenIssueLimiter,
  examLaunchTokenIssueUserLimiter,
  examLaunchTokenRedeemLimiter,
  examTokenValidationLimiter,
  examCodeRunLimiter,
  examProctorHeartbeatLimiter,
} from "../middleware/rateLimiter.js";
import {
  createExam,
  getTeacherExams,
  getExamSubmissions,
  downloadSebConfig,
  getStudentSebLaunchConfig,
  uploadExamImage,
  generateAiQuestions,
  getTeacherExamAnalytics,
  publishExam,
  pauseExam,
  resumeExam,
  publishResults,
  archiveExam,
  gradeSubmission,
  validateExamToken,
  startExamSession,
  getExamSessionStatus,
  submitExam,
  logCheating,
  autosaveExam,
  proctorHeartbeat,
  getExamLiveMonitor,
} from "../controller/ExamController.js";

const router = express.Router();

// ── Teacher (protected) ──────────────────────────────────────────────
router.post("/", protectTeacher, createExam);
router.get("/", protectTeacher, getTeacherExams);
router.get("/analytics", protectTeacher, getTeacherExamAnalytics);
router.get("/:examId/submissions", protectTeacher, getExamSubmissions);
router.use("/:examId/submissions", gradingRoutes);
router.get("/:examId/seb-config", protectTeacher, downloadSebConfig);
router.post("/:examId/publish", protectTeacher, publishExam);
router.put("/:examId/publish", protectTeacher, publishExam);
router.post("/:examId/pause", protectTeacher, pauseExam);
router.post("/:examId/resume", protectTeacher, resumeExam);
router.post("/:examId/publish-results", protectTeacher, publishResults);
router.post("/:examId/archive", protectTeacher, archiveExam);
router.patch("/:examId/submissions/:submissionId/grade", protectTeacher, gradeSubmission);
router.get("/:examId/live-monitor", protectTeacher, getExamLiveMonitor);
router.post("/upload-image", protectTeacher, uploadExamImage);
router.post("/generate-ai-questions", protectTeacher, generateAiQuestions);

// ── Legacy SEB launch route (disabled; configurations are student-bound) ──
router.get("/student/seb-launch", getStudentSebLaunchConfig);

// ── Student (protected — normal browser tab, already logged in) ─────
router.get("/student", protect, getStudentExams);
router.get("/student/:examId/details", protect, getStudentExamDetails);
router.post(
  "/student/:examId/seb-config",
  protect,
  examLaunchTokenIssueLimiter,
  examLaunchTokenIssueUserLimiter,
  downloadStudentSebConfig,
);
router.get(
  "/student/:examId/seb-config/:launchToken",
  serveStudentSebConfig,
);
router.post(
  "/student/seb-launch-token/redeem",
  examLaunchTokenRedeemLimiter,
  redeemSebLaunchToken,
);
router.post(
  "/student/launch-token/redeem",
  protect,
  examLaunchTokenRedeemLimiter,
  redeemBrowserExamLaunchToken,
);
router.post("/student/validate-token", protect, examTokenValidationLimiter, validateExamToken);
router.post(
  "/student/:examId/launch-token",
  protect,
  examLaunchTokenIssueLimiter,
  examLaunchTokenIssueUserLimiter,
  createBrowserExamLaunchToken,
);
router.get("/student/:examId/start", protectStudentExam, startExamSession);
router.post(
  "/student/:examId/questions/:questionId/run",
  protectStudentExam,
  examCodeRunLimiter,
  runStudentExamCode,
);
router.get("/student/:examId/session-status", protectStudentExam, getExamSessionStatus);
router.post("/student/:examId/submit", protectStudentExam, submitExam);
router.post("/student/:examId/log-cheating", protectStudentExam, logCheating);
router.post("/student/:examId/autosave", protectStudentExam, autosaveExam);
router.post(
  "/student/:examId/proctor-heartbeat",
  protectStudentExam,
  examProctorHeartbeatLimiter,
  proctorHeartbeat,
);

export default router;