/**
 * results.service.js
 * Computes statistical summaries and per-question analytics from submissions.
 */

/**
 * Compute exam-level statistics from a list of graded submissions.
 * @param {Array} submissions  — populated Submission documents
 * @param {Array} questions    — exam.questions array
 * @returns {object}
 */
export function computeExamStats(submissions, questions) {
  const graded = submissions.filter((s) =>
    ["graded", "published", "auto-graded"].includes(s.status)
  );

  if (graded.length === 0) {
    return {
      totalSubmissions: submissions.length,
      gradedCount: 0,
      avgScore: 0,
      highScore: 0,
      lowScore: 0,
      median: 0,
      passRate: 0,
      failRate: 0,
      passThreshold: 60,
      gradeDistribution: [],
      questionAnalysis: [],
    };
  }

  const totalMaxMarks =
    questions.reduce((s, q) => s + (q.marks || 0), 0) || 1;

  const scores = graded.map((s) =>
    Math.round(((s.totalScore || 0) / totalMaxMarks) * 100)
  );

  scores.sort((a, b) => a - b);

  const avg     = scores.reduce((a, b) => a + b, 0) / scores.length;
  const median  = scores[Math.floor(scores.length / 2)];
  const high    = scores[scores.length - 1];
  const low     = scores[0];
  const pass    = scores.filter((s) => s >= 60).length;
  const passRate = Math.round((pass / scores.length) * 100);

  // Grade distribution buckets (0-9, 10-19, ..., 90-100)
  const buckets = Array.from({ length: 10 }, (_, i) => ({
    range: `${i * 10}-${i * 10 + 9}`,
    count: 0,
  }));
  buckets.push({ range: "100", count: 0 });

  scores.forEach((s) => {
    const idx = Math.min(Math.floor(s / 10), 10);
    buckets[idx].count++;
  });

  // Per-question analytics
  const questionAnalysis = questions.map((q) => {
    const qId = q._id.toString();
    let correctCount   = 0;
    let totalAttempted = 0;
    let totalEarned    = 0;

    graded.forEach((sub) => {
      const ans = sub.answers.find((a) => a.questionId?.toString() === qId);
      if (!ans) return;
      totalAttempted++;
      totalEarned += ans.finalScore || 0;
      if ((ans.finalScore || 0) >= q.marks) correctCount++;
    });

    const avgEarned   = totalAttempted > 0 ? totalEarned / totalAttempted : 0;
    const correctRate = totalAttempted > 0 ? Math.round((correctCount / totalAttempted) * 100) : 0;

    // Difficulty: > 80% correct = easy, < 40% = hard
    let difficulty = "medium";
    if (correctRate > 80) difficulty = "easy";
    else if (correctRate < 40) difficulty = "hard";

    return {
      questionId:    qId,
      questionText:  q.question?.substring(0, 80) + (q.question?.length > 80 ? "…" : ""),
      type:          q.type,
      maxMarks:      q.marks,
      avgEarned:     Math.round(avgEarned * 10) / 10,
      correctRate,
      difficulty,
      attempted:     totalAttempted,
    };
  });

  return {
    totalSubmissions: submissions.length,
    gradedCount:      graded.length,
    avgScore:         Math.round(avg * 10) / 10,
    highScore:        high,
    lowScore:         low,
    median,
    passRate,
    failRate:         100 - passRate,
    passThreshold:    60,
    gradeDistribution: buckets.filter((b) => b.count > 0 || true),
    questionAnalysis,
    totalMaxMarks,
  };
}
