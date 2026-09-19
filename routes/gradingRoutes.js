import express from "express";
import { protectTeacher } from "../middleware/ProtectTeacher.js";
import {
  listSubmissions,
  getSubmissionsSummary,
  getSubmissionDetail,
  saveGrading,
  aiAssist,
  generateAiFeedback,
  publishSubmission,
  bulkPublish,
  getExamResults,
  getSubmissionLogs2,
} from "../controller/GradingController.js";

const router = express.Router({ mergeParams: true }); // mergeParams for :examId

// All routes require teacher auth
router.use(protectTeacher);

// Submission list & summary
router.get("/",         listSubmissions);
router.get("/summary",  getSubmissionsSummary);
router.post("/bulk-publish", bulkPublish);

// Results dashboard
router.get("/results",  getExamResults);

// Single submission
router.get("/:subId",          getSubmissionDetail);
router.put("/:subId/grade",    saveGrading);
router.post("/:subId/ai-assist",   aiAssist);
router.post("/:subId/ai-feedback", generateAiFeedback);
router.put("/:subId/publish",  publishSubmission);
router.get("/:subId/logs",     getSubmissionLogs2);

export default router;
