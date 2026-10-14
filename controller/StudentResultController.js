import Submission from "../model/Submission.js";
import Exam from "../model/Exam.js";
import GradeAppeal from "../model/GradeAppeal.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";

// ─── GET /api/student/results ─────────────────────────────────────────────────
export const getMyResults = catchAsync(async (req, res) => {
  const studentId = req.user._id;

  const submissions = await Submission.find({
    studentId,
    resultsVisible: true,
    status: "published",
  })
    .populate("examId", "title duration questions classId")
    .select("-answers.privateNotes -answers.aiSuggestions")
    .sort({ publishedAt: -1 })
    .lean();

  const results = submissions.map((s) => {
    const totalMax = s.examId?.questions?.reduce((acc, q) => acc + q.marks, 0) || 0;
    const pct = totalMax > 0 ? Math.round((s.totalScore / totalMax) * 100) : 0;
    return {
      _id: s._id,
      examId: s.examId?._id,
      examTitle: s.examId?.title,
      totalScore: s.totalScore,
      totalMaxMarks: totalMax,
      percentage: pct,
      passed: pct >= 60,
      submittedAt: s.submittedAt,
      publishedAt: s.publishedAt,
      status: s.status,
      questionCount: s.answers?.length || 0,
    };
  });

  res.json({ status: "success", data: { results } });
});

// ─── GET /api/student/results/:submissionId ───────────────────────────────────
export const getMySubmissionResult = catchAsync(async (req, res) => {
  const studentId = req.user._id;
  const { submissionId } = req.params;

  const submission = await Submission.findOne({
    _id: submissionId,
    studentId,
    resultsVisible: true,
    status: "published",
  })
    .populate("examId", "title duration questions")
    .lean();

  if (!submission) throw new AppError("Result not available yet", 404);

  const exam = submission.examId;
  const totalMax = exam?.questions?.reduce((acc, q) => acc + q.marks, 0) || 0;

  // Build student-safe answer view (no private notes, no raw AI suggestions)
  const answersForStudent = submission.answers.map((ans) => {
    const q = exam?.questions?.find(
      (q) => q._id?.toString() === ans.questionId?.toString()
    );
    return {
      questionId: ans.questionId,
      questionText: q?.question || "",
      questionType: ans.type,
      maxMarks: q?.marks || 0,
      autoScore: ans.autoScore,
      finalScore: ans.finalScore,
      studentAnswer: ans.answer,
      designSnapshot: ans.designSnapshot,
      fileUrls: ans.fileUrls || [],
      codeOutput: ans.codeOutput || "",
      correctAnswer: q?.answer,         // visible after publish
      teacherFeedback: ans.teacherFeedback,
      aiFeedback: ans.aiFeedback,
      rubricScores: ans.rubricScores,
      options: q?.options,
      explanation: q?.explanation,    // from question bank if set
    };
  });

  // Fetch any appeals the student made for this submission
  const appeals = await GradeAppeal.find({ submissionId, studentId })
    .select("questionId status reason teacherNote modifiedScore createdAt resolvedAt")
    .lean();

  res.json({
    status: "success",
    data: {
      submission: {
        _id: submission._id,
        examId: exam?._id,
        examTitle: exam?.title,
        totalScore: submission.totalScore,
        totalMaxMarks: totalMax,
        percentage: totalMax > 0 ? Math.round((submission.totalScore / totalMax) * 100) : 0,
        passed: totalMax > 0 && (submission.totalScore / totalMax) >= 0.6,
        submittedAt: submission.submittedAt,
        publishedAt: submission.publishedAt,
        startedAt: submission.startedAt,
        duration: exam?.duration,
        answers: answersForStudent,
        appeals,
      },
    },
  });
});
