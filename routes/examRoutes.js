// backend/routes/examRoutes.js
import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { requireExamGuard } from "../middleware/RequireExamGuard.js";
import { protectTeacher } from "../middleware/ProtectTeacher.js";
import gradingRoutes from "./gradingRoutes.js";
import {
  createExamGuardLaunchTicket,
  redeemExamGuardLaunchTicket,
} from "../controller/ExamLaunchController.js";
import { runStudentExamCode } from "../controller/ExamCodeController.js";
import {
  getStudentExamDetails,
  getStudentExams,
} from "../controller/StudentExamController.js";
import {
  launchTicketIssueLimiter,
  launchTicketIssueUserLimiter,
  launchTicketRedeemLimiter,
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
  createExamLaunchToken,
  consumeExamLaunchToken,
  recordExamFault,
  getFaultStatus,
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

// ── Public — fetched by SEB itself, no cookies/JWT available ─────────
router.get("/student/seb-launch", getStudentSebLaunchConfig);
router.get("/session/:launchToken", consumeExamLaunchToken); // <-- the missing route

// ── Student (protected — normal browser tab, already logged in) ─────
router.get("/student", protect, getStudentExams);
router.get("/student/:examId/details", protect, getStudentExamDetails);
router.post(
  "/student/launch-ticket/redeem",
  launchTicketRedeemLimiter,
  redeemExamGuardLaunchTicket,
);
router.post("/student/validate-token", protect, validateExamToken);
router.post(
  "/student/:examId/launch-ticket",
  protect,
  launchTicketIssueLimiter,
  launchTicketIssueUserLimiter,
  createExamGuardLaunchTicket,
);
router.post("/student/:examId/launch-token", protect, createExamLaunchToken); // <-- also missing
router.get("/student/:examId/start", protect, requireExamGuard, startExamSession);
router.post(
  "/student/:examId/questions/:questionId/run",
  protect,
  requireExamGuard,
  examCodeRunLimiter,
  runStudentExamCode,
);
router.get("/student/:examId/session-status", protect, requireExamGuard, getExamSessionStatus);
router.post("/student/:examId/submit", protect, requireExamGuard, submitExam);
router.post("/student/:examId/log-cheating", protect, requireExamGuard, logCheating);
router.post("/student/:examId/autosave", protect, requireExamGuard, autosaveExam);
router.post(
  "/student/:examId/proctor-heartbeat",
  protect,
  requireExamGuard,
  examProctorHeartbeatLimiter,
  proctorHeartbeat,
);
router.post("/student/:examId/record-fault", protect, requireExamGuard, recordExamFault);
router.get("/student/:examId/fault-status", protect, requireExamGuard, getFaultStatus);

export default router;