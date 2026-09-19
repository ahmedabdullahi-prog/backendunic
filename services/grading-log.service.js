import GradingLog from "../model/GradingLog.js";

/**
 * Log a grading action.
 */
export async function logGradingAction({
  submissionId, examId, studentId, teacherId = null,
  action, questionId = null, before = null, after = null, note = "",
}) {
  try {
    await GradingLog.create({
      submissionId, examId, studentId, teacherId,
      action, questionId, before, after, note,
      timestamp: new Date(),
    });
  } catch {
    // Non-fatal — never block grading for a log failure
  }
}

/**
 * Fetch all logs for a submission, newest first.
 */
export async function getSubmissionLogs(submissionId) {
  return GradingLog.find({ submissionId })
    .populate("teacherId", "fullName email")
    .sort({ timestamp: -1 })
    .lean();
}

/**
 * Fetch all logs for an exam.
 */
export async function getExamLogs(examId) {
  return GradingLog.find({ examId })
    .populate("teacherId", "fullName email")
    .populate("studentId", "fullName studentId")
    .sort({ timestamp: -1 })
    .lean();
}
