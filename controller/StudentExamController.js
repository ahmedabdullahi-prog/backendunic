import mongoose from "mongoose";
import Class from "../model/class.js";
import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";
import {
  assertStudentEnrolledInExam,
  isExamClassEnrollmentRequired,
  resolveStudentRecord,
} from "../services/examEligibility.service.js";
import { syncExamStatuses, syncSingleExamStatus } from "../services/Examlifecycle.service.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";

const TERMINAL_SUBMISSION_STATUSES = new Set([
  "submitted",
  "auto-graded",
  "manual-review",
  "graded",
  "published",
]);
const STUDENT_VISIBLE_EXAM_STATUSES = new Set([
  "published",
  "scheduled",
  "active",
  "paused",
  "expired",
  "grading",
  "graded",
  "results_published",
]);
const DASHBOARD_EXAM_STATUSES = new Set([
  "upcoming",
  "available",
  "in-progress",
  "attempt-expired",
  "submitted",
  "paused",
]);

function studentExamSummary(exam, submission, now) {
  const hasSubmitted = TERMINAL_SUBMISSION_STATUSES.has(submission?.status);
  const attemptExpired = submission?.status === "in-progress" &&
    submission.sessionEndsAt &&
    new Date(submission.sessionEndsAt) <= now;
  const inWindow = now >= new Date(exam.availableFrom) &&
    now <= new Date(exam.availableUntil);
  const lifecycleAllowsEntry = ["published", "scheduled", "active"].includes(exam.status);
  const canStart = !hasSubmitted &&
    !attemptExpired &&
    inWindow &&
    lifecycleAllowsEntry;

  let status = exam.status;
  if (hasSubmitted) status = "submitted";
  else if (attemptExpired) status = "attempt-expired";
  else if (submission?.status === "in-progress") status = "in-progress";
  else if (exam.status === "paused") status = "paused";
  else if (now < new Date(exam.availableFrom)) status = "upcoming";
  else if (now > new Date(exam.availableUntil)) status = "closed";
  else if (canStart) status = "available";

  return {
    id: String(exam._id),
    title: exam.title,
    instructions: exam.instructions || "",
    availableFrom: new Date(exam.availableFrom).toISOString(),
    availableUntil: new Date(exam.availableUntil).toISOString(),
    duration: exam.timeLimit,
    status,
    canStart,
    canUseExamGuard: canStart &&
      !exam.security?.sebRequired &&
      !exam.security?.microphoneRequired &&
      !exam.security?.browserLock,
    sebRequired: Boolean(exam.security?.sebRequired),
    attemptStatus: submission?.status || null,
    sessionEndsAt: submission?.sessionEndsAt?.toISOString?.() || null,
    security: {
      sebRequired: Boolean(exam.security?.sebRequired),
      fullscreenRequired: Boolean(exam.security?.fullscreenRequired),
      cameraRequired: Boolean(exam.security?.cameraRequired),
      microphoneRequired: Boolean(exam.security?.microphoneRequired),
      browserLock: Boolean(exam.security?.browserLock),
      disableCopy: Boolean(exam.security?.disableCopy),
      disablePaste: Boolean(exam.security?.disablePaste),
      disableRightClick: Boolean(exam.security?.disableRightClick),
      detectTabSwitch: Boolean(exam.security?.detectTabSwitch),
      autoSubmit: Boolean(exam.security?.autoSubmit),
      recordViolations: exam.security?.recordViolations !== false,
    },
  };
}

async function findStudentExams(user) {
  if (!user || user.role !== "student" || user.status !== "active") {
    throw new AppError("An active student account is required to view exams.", 403);
  }
  const enrollmentRequired = isExamClassEnrollmentRequired();
  const student = enrollmentRequired ? await resolveStudentRecord(user) : null;
  if (enrollmentRequired && !student) return [];
  const classFilter = enrollmentRequired
    ? { students: student._id, status: "active" }
    : { status: "active" };
  const classes = await Class.find(classFilter).select("_id").lean();
  if (classes.length === 0) return [];

  const exams = await Exam.find({
    classId: { $in: classes.map((classRecord) => classRecord._id) },
    status: { $ne: "draft" },
  }).sort({ availableFrom: 1 }).select(
    "title instructions classId availableFrom availableUntil timeLimit status security",
  );
  await syncExamStatuses(exams);
  const visibleExams = exams.filter((exam) => STUDENT_VISIBLE_EXAM_STATUSES.has(exam.status));
  if (visibleExams.length === 0) return [];

  const submissions = await Submission.find({
    studentId: user._id,
    examId: { $in: visibleExams.map((exam) => exam._id) },
  }).select("examId status sessionEndsAt").lean();
  const submissionByExamId = new Map(
    submissions.map((submission) => [String(submission.examId), submission]),
  );
  const now = new Date();
  return visibleExams
    .map((exam) => studentExamSummary(exam, submissionByExamId.get(String(exam._id)), now))
    .filter((exam) => DASHBOARD_EXAM_STATUSES.has(exam.status))
    .sort((left, right) => left.availableFrom.localeCompare(right.availableFrom));
}

export const getStudentExams = catchAsync(async (req, res) => {
  const exams = await findStudentExams(req.user);
  res.set("Cache-Control", "no-store");
  res.status(200).json({
    status: "success",
    data: { exams },
  });
});

export const getStudentExamDetails = catchAsync(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.examId)) {
    throw new AppError("Invalid exam id.", 400);
  }

  const exam = await Exam.findById(req.params.examId).populate(
    "classId",
    "students status",
  );
  if (!exam) throw new AppError("Exam not found.", 404);
  await assertStudentEnrolledInExam(req.user, exam);
  await syncSingleExamStatus(exam);
  if (!STUDENT_VISIBLE_EXAM_STATUSES.has(exam.status)) {
    throw new AppError("Exam not found.", 404);
  }

  const submission = await Submission.findOne({
    examId: exam._id,
    studentId: req.user._id,
  }).select("status sessionEndsAt").lean();
  const details = studentExamSummary(exam, submission, new Date());
  res.set("Cache-Control", "no-store");
  res.status(200).json({
    status: "success",
    data: { exam: details },
  });
});
