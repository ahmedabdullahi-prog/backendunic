/**
 * grading.service.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Handles all automatic grading logic for objective question types.
 * Manual/subjective types receive score=0 and trigger "manual-review" status.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// Types that can be auto-graded
const AUTO_GRADABLE = new Set([
  "mcq", "multi_select", "truefalse", "fill_blank",
  "matching", "ordering", "numerical",
]);

// Types that always need teacher review
const MANUAL_REVIEW_TYPES = new Set([
  "essay", "short_answer", "programming", "html_css_js",
  "react_project", "ui_design", "file_upload",
  "lab", "os_linux", "os_windows", "design_lab", "networking_lab",
]);

/**
 * Normalize a string for comparison.
 */
const normalize = (str) =>
  String(str ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

/**
 * Grade a single answer against the question.
 * @returns {{ score: number, isAuto: boolean }}
 */
export function gradeAnswer(question, studentAnswer) {
  const type = question.type;
  const maxMarks = question.marks || 0;

  if (MANUAL_REVIEW_TYPES.has(type)) {
    return { score: 0, isAuto: false };
  }

  // ── MCQ ────────────────────────────────────────────────────────────────────
  if (type === "mcq" || type === "truefalse") {
    const correct =
      normalize(question.answer) === normalize(studentAnswer);
    return { score: correct ? maxMarks : 0, isAuto: true };
  }

  // ── Multi-select ───────────────────────────────────────────────────────────
  if (type === "multi_select") {
    const correctSet = new Set(
      (Array.isArray(question.answer) ? question.answer : []).map(normalize)
    );
    const studentSet = new Set(
      (Array.isArray(studentAnswer) ? studentAnswer : []).map(normalize)
    );
    // Full marks only if sets are identical
    const isExact =
      correctSet.size === studentSet.size &&
      [...correctSet].every((v) => studentSet.has(v));
    if (isExact) return { score: maxMarks, isAuto: true };

    // Partial: correct selections minus wrong selections, floored at 0
    const correctCount = [...studentSet].filter((v) => correctSet.has(v)).length;
    const wrongCount = [...studentSet].filter((v) => !correctSet.has(v)).length;
    const partial = Math.max(
      0,
      Math.round(((correctCount - wrongCount) / correctSet.size) * maxMarks * 10) / 10
    );
    return { score: Math.min(partial, maxMarks), isAuto: true };
  }

  // ── Fill blank ─────────────────────────────────────────────────────────────
  if (type === "fill_blank") {
    const correct = normalize(question.answer) === normalize(studentAnswer);
    return { score: correct ? maxMarks : 0, isAuto: true };
  }

  // ── Matching ───────────────────────────────────────────────────────────────
  // question.answer = { "A": "1", "B": "2", ... }
  // studentAnswer   = { "A": "1", "B": "3", ... }
  if (type === "matching") {
    const correctPairs = question.answer || {};
    const studentPairs = studentAnswer || {};
    const total = Object.keys(correctPairs).length;
    if (total === 0) return { score: 0, isAuto: true };

    const correctCount = Object.keys(correctPairs).filter(
      (k) => normalize(correctPairs[k]) === normalize(studentPairs[k])
    ).length;
    const partial = Math.round((correctCount / total) * maxMarks * 10) / 10;
    return { score: partial, isAuto: true };
  }

  // ── Ordering ───────────────────────────────────────────────────────────────
  // Full marks for perfect order, partial via Kendall-tau distance
  if (type === "ordering") {
    const correct = Array.isArray(question.answer) ? question.answer.map(normalize) : [];
    const student = Array.isArray(studentAnswer) ? studentAnswer.map(normalize) : [];
    const n = correct.length;
    if (n === 0) return { score: 0, isAuto: true };

    // Build rank map from correct answer
    const correctRank = {};
    correct.forEach((v, i) => { correctRank[v] = i; });

    // Count concordant - discordant pairs in student answer
    let concordant = 0;
    let total = (n * (n - 1)) / 2;
    for (let i = 0; i < student.length - 1; i++) {
      for (let j = i + 1; j < student.length; j++) {
        const ri = correctRank[student[i]] ?? 0;
        const rj = correctRank[student[j]] ?? 0;
        if (ri < rj) concordant++;
      }
    }
    const tau = total > 0 ? concordant / total : 0;
    return { score: Math.round(tau * maxMarks * 10) / 10, isAuto: true };
  }

  // ── Numerical ─────────────────────────────────────────────────────────────
  if (type === "numerical") {
    const correctNum = parseFloat(question.answer);
    const studentNum = parseFloat(studentAnswer);
    if (isNaN(correctNum) || isNaN(studentNum))
      return { score: 0, isAuto: true };
    const tolerance = question.tolerance ?? 0.01;
    const correct = Math.abs(correctNum - studentNum) <= Math.abs(correctNum * tolerance);
    return { score: correct ? maxMarks : 0, isAuto: true };
  }

  return { score: 0, isAuto: false };
}

/**
 * Auto-grade all answers in a submission.
 * Mutates submission.answers in-place.
 * Returns { totalAutoScore, status, needsReview }
 */
export function autoGradeSubmission(exam, answers) {
  let totalAutoScore = 0;
  let totalMaxMarks = 0;
  let needsManualReview = false;

  const processedAnswers = (answers || []).map((ans) => {
    const question = exam.questions.id(ans.questionId);
    if (!question) return { ...ans, autoScore: 0, finalScore: 0 };

    totalMaxMarks += question.marks;
    const { score, isAuto } = gradeAnswer(question, ans.answer);

    if (!isAuto) needsManualReview = true;

    totalAutoScore += score;
    return {
      questionId:      ans.questionId,
      type:            ans.type || question.type,
      answer:          ans.answer,
      designSnapshot:  ans.designSnapshot,
      codeOutput:      ans.codeOutput || "",
      fileUrls:        ans.fileUrls || [],
      autoScore:       score,
      manualScore:     null,
      finalScore:      score,
      teacherFeedback: "",
      privateNotes:    "",
      aiFeedback:      "",
      rubricScores:    [],
    };
  });

  const status = needsManualReview ? "manual-review" : "auto-graded";

  return {
    processedAnswers,
    totalAutoScore: Math.round(totalAutoScore * 10) / 10,
    totalMaxMarks,
    status,
    needsReview: needsManualReview,
  };
}

/**
 * Compute final scores after teacher grading.
 * finalScore = manualScore (if set) else autoScore
 */
export function computeFinalScores(submission) {
  let total = 0;
  submission.answers.forEach((ans) => {
    const final =
      ans.manualScore !== null && ans.manualScore !== undefined
        ? ans.manualScore
        : ans.autoScore;
    ans.finalScore = Math.max(0, final);
    total += ans.finalScore;
  });
  submission.totalScore = Math.round(total * 10) / 10;
  if (submission.totalManualScore !== undefined) {
    submission.totalManualScore = total;
  }
  return submission;
}

/**
 * Compute similarity score between two text answers (0-100).
 * Uses normalized Levenshtein-based similarity.
 */
export function computeSimilarity(textA, textB) {
  const a = normalize(textA);
  const b = normalize(textB);
  if (!a || !b) return 0;
  if (a === b) return 100;

  const longer  = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;
  const dist    = levenshtein(longer, shorter);
  return Math.round(((longer.length - dist) / longer.length) * 100);
}

function levenshtein(s, t) {
  const m = s.length, n = t.length;
  const dp = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        s[i - 1] === t[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

/**
 * Detect high-similarity pairs across all submissions for the same question.
 * Returns array of { subIdA, subIdB, similarity } for pairs >= threshold.
 */
export function detectSimilarPairs(submissions, questionId, threshold = 70) {
  const answers = submissions
    .map((s) => ({
      subId: s._id.toString(),
      text:  String(s.answers.find((a) => a.questionId?.toString() === questionId.toString())?.answer || ""),
    }))
    .filter((a) => a.text.trim().length > 20); // skip empty/tiny answers

  const pairs = [];
  for (let i = 0; i < answers.length; i++) {
    for (let j = i + 1; j < answers.length; j++) {
      const sim = computeSimilarity(answers[i].text, answers[j].text);
      if (sim >= threshold) {
        pairs.push({ subIdA: answers[i].subId, subIdB: answers[j].subId, similarity: sim });
      }
    }
  }
  return pairs;
}
