import mongoose from "mongoose";
import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";
import GradeAppeal from "../model/GradeAppeal.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import { autoGradeSubmission, computeFinalScores } from "../services/grading.service.js";
import { getTeacherAiAssist, generateStudentFeedback } from "../services/ai-grading.service.js";
import { computeExamStats } from "../services/results.service.js";
import { logGradingAction, getSubmissionLogs } from "../services/grading-log.service.js";

// ─── Helper: verify teacher owns the exam ─────────────────────────────────────
async function requireTeacherExam(examId, teacherId) {
  const exam = await Exam.findOne({ _id: examId, teacherId });
  if (!exam) throw new AppError("Exam not found or unauthorized", 404);
  return exam;
}

// ─── GET /teacher/:examId/submissions ─────────────────────────────────────────
export const listSubmissions = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const teacherId = req.user._id;
  await requireTeacherExam(examId, teacherId);

  const submissions = await Submission.find({ examId })
    .populate("studentId", "fullName email studentId universityId")
    .sort({ submittedAt: -1 })
    .lean();

  // Compute flags on the fly
  const enriched = submissions.map((s) => ({
    ...s,
    violationCount: s.cheatingLogs?.length || 0,
    flags: [
      ...(s.flags || []),
      ...(s.cheatingLogs?.length >= 3 ? ["violations"] : []),
      ...(s.similarity >= 70 ? ["high_similarity"] : []),
    ],
  }));

  res.json({ status: "success", results: enriched.length, data: { submissions: enriched } });
});

// ─── GET /teacher/:examId/submissions/summary ─────────────────────────────────
export const getSubmissionsSummary = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const teacherId = req.user._id;
  const exam = await requireTeacherExam(examId, teacherId);

  const submissions = await Submission.find({ examId }).lean();
  const stats = computeExamStats(submissions, exam.questions);

  res.json({ status: "success", data: { stats, exam: { title: exam.title, totalMaxMarks: exam.questions.reduce((s, q) => s + q.marks, 0) } } });
});

// ─── GET /teacher/:examId/submissions/:subId ──────────────────────────────────
export const getSubmissionDetail = catchAsync(async (req, res) => {
  const { examId, subId } = req.params;
  const teacherId = req.user._id;
  const exam = await requireTeacherExam(examId, teacherId);

  const submission = await Submission.findOne({ _id: subId, examId })
    .populate("studentId", "fullName email studentId universityId")
    .lean();
  if (!submission) throw new AppError("Submission not found", 404);

  // Log "opened" action
  await logGradingAction({
    submissionId: subId, examId, studentId: submission.studentId?._id || submission.studentId,
    teacherId, action: "opened",
  });

  // Merge question text into each answer for the workspace
  const answersWithMeta = submission.answers.map((ans) => {
    const q = exam.questions.id(ans.questionId);
    return {
      ...ans,
      questionText: q?.question || "",
      questionType: q?.type || ans.type,
      maxMarks: q?.marks || 0,
      options: q?.options,
      correctAnswer: q?.answer,
      starterCode: q?.starterCode,
      sqlSchema: q?.sqlSchema,
      rubricId: q?.rubricId,
      environment: q?.environment,
      image: q?.image,
    };
  });

  res.json({
    status: "success",
    data: {
      submission: { ...submission, answers: answersWithMeta },
      exam: {
        title: exam.title,
        duration: exam.duration,
        totalMaxMarks: exam.questions.reduce((s, q) => s + q.marks, 0),
      },
    },
  });
});

// ─── PUT /teacher/:examId/submissions/:subId/grade ───────────────────────────
// body: { answers: [{questionId, manualScore, teacherFeedback, privateNotes, rubricScores}], finalize: boolean }
export const saveGrading = catchAsync(async (req, res) => {
  const { examId, subId } = req.params;
  const teacherId = req.user._id;
  const { answers = [], finalize = false } = req.body;

  await requireTeacherExam(examId, teacherId);

  const submission = await Submission.findOne({ _id: subId, examId });
  if (!submission) throw new AppError("Submission not found", 404);

  // Apply teacher scores answer by answer
  for (const update of answers) {
    const ans = submission.answers.find(
      (a) => a.questionId?.toString() === update.questionId
    );
    if (!ans) continue;

    const maxMarks = update.maxMarks || 0;
    const prevScore = ans.manualScore;

    if (update.manualScore !== undefined && update.manualScore !== null) {
      ans.manualScore = Math.max(0, Math.min(Number(update.manualScore), maxMarks));
    }
    if (update.teacherFeedback !== undefined) ans.teacherFeedback = update.teacherFeedback;
    if (update.privateNotes !== undefined) ans.privateNotes = update.privateNotes;
    if (update.rubricScores !== undefined) ans.rubricScores = update.rubricScores;
    ans.gradedBy = teacherId;
    ans.gradedAt = new Date();

    // Log score changes
    if (prevScore !== ans.manualScore) {
      await logGradingAction({
        submissionId: subId, examId, studentId: submission.studentId,
        teacherId, action: "score_changed", questionId: update.questionId,
        before: prevScore, after: ans.manualScore,
      });
    }
  }

  // Recompute totals
  computeFinalScores(submission);

  if (finalize) {
    submission.status = "graded";
    submission.gradingDraftSavedAt = null;
    await logGradingAction({
      submissionId: subId, examId, studentId: submission.studentId,
      teacherId, action: "finalized",
      after: submission.totalScore,
    });
  } else {
    submission.gradingDraftSavedAt = new Date();
    await logGradingAction({
      submissionId: subId, examId, studentId: submission.studentId,
      teacherId, action: "draft_saved",
    });
  }

  await submission.save();
  res.json({ status: "success", data: { submission } });
});

// ─── POST /teacher/:examId/submissions/:subId/ai-assist ──────────────────────
// body: { questionId }
export const aiAssist = catchAsync(async (req, res) => {
  const { examId, subId } = req.params;
  const teacherId = req.user._id;
  const { questionId } = req.body;

  const exam = await requireTeacherExam(examId, teacherId);
  const submission = await Submission.findOne({ _id: subId, examId }).lean();
  if (!submission) throw new AppError("Submission not found", 404);

  const question = exam.questions.id(questionId);
  if (!question) throw new AppError("Question not found", 404);

  const ans = submission.answers.find(
    (a) => a.questionId?.toString() === questionId
  );

  const suggestions = await getTeacherAiAssist({
    questionText: question.question,
    questionType: question.type,
    maxMarks: question.marks,
    studentAnswer: ans?.answer,
    codeOutput: ans?.codeOutput,
    expectedOutput: question.testCases?.[0]?.expectedOutput,
  });

  await logGradingAction({
    submissionId: subId, examId, studentId: submission.studentId,
    teacherId, action: "ai_used", questionId,
    after: { suggestedScore: suggestions.suggestedScore },
  });

  res.json({ status: "success", data: { suggestions } });
});

// ─── POST /teacher/:examId/submissions/:subId/ai-feedback ────────────────────
export const generateAiFeedback = catchAsync(async (req, res) => {
  const { examId, subId } = req.params;
  const teacherId = req.user._id;

  const exam = await requireTeacherExam(examId, teacherId);
  const submission = await Submission.findOne({ _id: subId, examId });
  if (!submission) throw new AppError("Submission not found", 404);

  const feedbackList = await generateStudentFeedback(submission.answers, exam);

  // Persist AI feedback into each answer
  feedbackList.forEach(({ questionId, feedback }) => {
    const ans = submission.answers.find(
      (a) => a.questionId?.toString() === questionId
    );
    if (ans) {
      ans.aiFeedback = feedback.explanation || "";
      ans.aiSuggestions = feedback;
    }
  });

  await submission.save();
  await logGradingAction({
    submissionId: subId, examId, studentId: submission.studentId,
    teacherId, action: "ai_feedback_generated",
  });

  res.json({ status: "success", data: { feedbackList } });
});

// ─── PUT /teacher/:examId/submissions/:subId/publish ─────────────────────────
export const publishSubmission = catchAsync(async (req, res) => {
  const { examId, subId } = req.params;
  const teacherId = req.user._id;

  await requireTeacherExam(examId, teacherId);
  const submission = await Submission.findOne({ _id: subId, examId });
  if (!submission) throw new AppError("Submission not found", 404);

  if (!["graded", "auto-graded"].includes(submission.status)) {
    throw new AppError("Cannot publish: submission must be graded first", 400);
  }

  submission.resultsVisible = true;
  submission.status = "published";
  submission.publishedAt = new Date();
  submission.publishedBy = teacherId;
  await submission.save();

  await logGradingAction({
    submissionId: subId, examId, studentId: submission.studentId,
    teacherId, action: "published", after: submission.totalScore,
  });

  res.json({ status: "success", data: { submission } });
});

// ─── POST /teacher/:examId/submissions/bulk-publish ──────────────────────────
export const bulkPublish = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const teacherId = req.user._id;
  await requireTeacherExam(examId, teacherId);

  const result = await Submission.updateMany(
    { examId, status: { $in: ["graded", "auto-graded"] }, resultsVisible: false },
    {
      $set: {
        resultsVisible: true,
        status: "published",
        publishedAt: new Date(),
        publishedBy: teacherId,
      },
    }
  );

  res.json({ status: "success", data: { modifiedCount: result.modifiedCount } });
});

// ─── GET /teacher/:examId/results ─────────────────────────────────────────────
export const getExamResults = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const teacherId = req.user._id;
  const exam = await requireTeacherExam(examId, teacherId);

  const submissions = await Submission.find({ examId })
    .populate("studentId", "fullName email studentId universityId")
    .lean();

  const stats = computeExamStats(submissions, exam.questions);

  res.json({
    status: "success",
    data: {
      stats,
      submissions: submissions.map((s) => ({
        _id: s._id,
        student: s.studentId,
        totalScore: s.totalScore,
        totalMaxMarks: exam.questions.reduce((acc, q) => acc + q.marks, 0),
        status: s.status,
        submittedAt: s.submittedAt,
        resultsVisible: s.resultsVisible,
      })),
    },
  });
});

// ─── GET /teacher/:examId/submissions/:subId/logs ────────────────────────────
export const getSubmissionLogs2 = catchAsync(async (req, res) => {
  const { examId, subId } = req.params;
  const teacherId = req.user._id;
  await requireTeacherExam(examId, teacherId);

  const logs = await getSubmissionLogs(subId);
  res.json({ status: "success", data: { logs } });
});
