export const canLogCheatingForSubmission = (submission) => {
  if (!submission) return false;
  if (submission.status === "in-progress") return true;
  if (submission.status === "submitted" && !submission.submittedAt) return true;
  if (["auto-graded", "graded", "completed"].includes(submission.status)) return false;
  return false;
};
