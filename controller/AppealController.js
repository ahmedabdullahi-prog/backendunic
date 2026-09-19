import GradeAppeal from "../model/GradeAppeal.js";
import Submission from "../model/Submission.js";
import Exam from "../model/Exam.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import { logGradingAction } from "../services/grading-log.service.js";
import { computeFinalScores } from "../services/grading.service.js";
import { createNotification } from "../services/notificationService.js";

// ─── Student: submit appeal ───────────────────────────────────────────────────
export const submitAppeal = catchAsync(async (req, res) => {
  const studentId = req.user._id;
  const { submissionId, examId, questionId, reason } = req.body;

  if (!reason?.trim()) throw new AppError("Reason is required", 400);

  // Verify submission belongs to student and is published
  const sub = await Submission.findOne({ _id: submissionId, studentId });
  if (!sub) throw new AppError("Submission not found", 404);
  if (!sub.resultsVisible) throw new AppError("Results not yet published", 403);

  // One appeal per question (or whole submission)
  const existing = await GradeAppeal.findOne({
    submissionId, studentId,
    questionId: questionId || null,
    status: "pending",
  });
  if (existing) throw new AppError("An active appeal already exists for this question", 409);

  const appeal = await GradeAppeal.create({
    submissionId, examId, studentId,
    questionId: questionId || null,
    reason,
    status: "pending",
  });

  await logGradingAction({
    submissionId, examId, studentId,
    action: "appeal_submitted",
    questionId: questionId || null,
    after: { reason },
  });
  // Notify the exam's teacher(s) so appeals are seen promptly (non-fatal)
  try {
    const exam = await Exam.findById(examId).select("title teacherId").lean();
    const teacherId = exam?.teacherId ? exam.teacherId.toString() : null;
    if (teacherId) {
      await createNotification({
        titleKey: "New grade appeal",
        messageKey: `A student submitted a grade appeal for ${exam.title || "your exam"}.`,
        type: "grade_appeal",
        actionUrl: "/teacher/appeals",
        recipientType: "specific_users",
        specificRecipients: [teacherId],
      });
    }
  } catch (notifErr) {
    // Non-fatal — do not block appeal creation if notification fails
    console.warn("Failed to send appeal notification:", notifErr?.message || notifErr);
  }

  res.status(201).json({ status: "success", data: { appeal } });
});

// ─── Teacher: list appeals for an exam ───────────────────────────────────────
export const listAppealsForTeacher = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.query;

  // Verify ownership
  if (examId) {
    const exam = await Exam.findOne({ _id: examId, teacherId });
    if (!exam) throw new AppError("Exam not found or unauthorized", 404);
  }

  const filter = examId ? { examId } : {};
  // Only show appeals for exams this teacher owns
  const ownedExams = await Exam.find({ teacherId }).select("_id").lean();
  const ownedIds = ownedExams.map((e) => e._id.toString());
  filter.examId = { $in: ownedIds };

  const appeals = await GradeAppeal.find(filter)
    .populate("studentId", "fullName studentId email")
    .populate("examId", "title")
    .sort({ createdAt: -1 })
    .lean();

  res.json({ status: "success", data: { appeals } });
});

// ─── Teacher: resolve appeal ──────────────────────────────────────────────────
// body: { status: "accepted"|"rejected"|"modified", teacherNote, modifiedScore }
export const resolveAppeal = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { id } = req.params;
  const { status, teacherNote, modifiedScore } = req.body;

  if (!["accepted", "rejected", "modified"].includes(status)) {
    throw new AppError("Invalid status", 400);
  }

  const appeal = await GradeAppeal.findById(id);
  if (!appeal) throw new AppError("Appeal not found", 404);

  // Verify teacher owns the exam
  const exam = await Exam.findOne({ _id: appeal.examId, teacherId });
  if (!exam) throw new AppError("Unauthorized", 403);

  appeal.status = status;
  appeal.teacherNote = teacherNote || "";
  appeal.resolvedAt = new Date();
  appeal.resolvedBy = teacherId;

  if (status === "modified" && modifiedScore !== undefined) {
    appeal.modifiedScore = Number(modifiedScore);

    // Apply modified score to submission
    const submission = await Submission.findById(appeal.submissionId);
    if (submission && appeal.questionId) {
      const ans = submission.answers.find(
        (a) => a.questionId?.toString() === appeal.questionId?.toString()
      );
      if (ans) {
        ans.manualScore = Math.max(0, Number(modifiedScore));
        computeFinalScores(submission);
        await submission.save();
      }
    }
  }

  await appeal.save();

  await logGradingAction({
    submissionId: appeal.submissionId,
    examId: appeal.examId,
    studentId: appeal.studentId,
    teacherId,
    action: "appeal_resolved",
    questionId: appeal.questionId,
    before: { status: "pending" },
    after: { status, modifiedScore },
  });

  res.json({ status: "success", data: { appeal } });
});

// ─── Student: list own appeals ────────────────────────────────────────────────
export const myAppeals = catchAsync(async (req, res) => {
  const studentId = req.user._id;
  const appeals = await GradeAppeal.find({ studentId })
    .populate("examId", "title")
    .sort({ createdAt: -1 })
    .lean();
  res.json({ status: "success", data: { appeals } });
});
