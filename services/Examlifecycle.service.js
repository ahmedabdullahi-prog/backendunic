// backend/services/examLifecycle.service.js
//
// The single source of truth for "what status should this exam actually be
// in right now." Nothing else should ever hand-set exam.status to "active",
// "expired", "grading", or "graded" — those four are always derived here,
// either from the clock or from submission progress. Only "draft",
// "published", "paused", "results_published", and "archived" are ever set
// directly, by an explicit teacher action (see examController.js).
//
//   draft → published → scheduled → active ⇄ paused → expired → grading
//   → graded → results_published → archived
//
import mongoose from "mongoose";
import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";

// Statuses that are purely a function of the clock once an exam has been
// published. Anything NOT in this list is either a manual/terminal state
// (draft, paused, results_published, archived) or a grading-progress state
// (grading, graded) — both of which are left untouched by the time check.
const TIME_DERIVED_STATUSES = new Set(["published", "scheduled", "active", "expired"]);

// Statuses where, once the window has closed, we additionally need to look
// at submission progress to decide between "expired" / "grading" / "graded".
const GRADING_ELIGIBLE_STATUSES = new Set(["expired", "grading", "graded"]);

/**
 * Pure function: given an exam doc/plain-object and a submissions summary,
 * return the status it SHOULD have right now. Does not touch the DB.
 */
export function deriveExamStatus(exam, { totalSubmissions = 0, needsReviewCount = 0 } = {}, now = new Date()) {
  const current = exam.status;

  // Manual-only states are never auto-changed by this function.
  if (current === "draft" || current === "paused" || current === "results_published" || current === "archived") {
    return current;
  }

  if (TIME_DERIVED_STATUSES.has(current) || GRADING_ELIGIBLE_STATUSES.has(current)) {
    const from = new Date(exam.availableFrom);
    const until = new Date(exam.availableUntil);

    if (now < from) return "scheduled";
    if (now <= until) return "active";

    // Past availableUntil — window is closed. Decide between
    // expired / grading / graded based on submission progress.
    if (totalSubmissions === 0) return "expired"; // nobody to grade yet
    if (needsReviewCount > 0) return "grading";
    return "graded"; // everything auto-graded, nothing pending manual review
  }

  // Unknown status — leave as-is rather than guessing.
  return current;
}

/**
 * Sync a single exam's status in the DB to whatever it should currently be.
 * Cheap enough to call on every teacher-facing read of that exam.
 * Returns the (possibly updated) exam document.
 */
export async function syncSingleExamStatus(examOrId) {
  const exam = examOrId instanceof mongoose.Document
    ? examOrId
    : await Exam.findById(examOrId);
  if (!exam) return null;

  if (!TIME_DERIVED_STATUSES.has(exam.status) && !GRADING_ELIGIBLE_STATUSES.has(exam.status)) {
    return exam; // manual/terminal state — nothing to sync
  }

  const now = new Date();
  const until = new Date(exam.availableUntil);

  let totalSubmissions = 0;
  let needsReviewCount = 0;

  // Only query submission counts if exam window is closed and grading status must be resolved
  if (now > until) {
    [totalSubmissions, needsReviewCount] = await Promise.all([
      Submission.countDocuments({ examId: exam._id }),
      Submission.countDocuments({ examId: exam._id, needsReview: true }),
    ]);
  }

  const next = deriveExamStatus(exam, { totalSubmissions, needsReviewCount }, now);
  if (next !== exam.status) {
    applyTransitionTimestamp(exam, next);
    exam.status = next;
    await exam.save();
  }
  return exam;
}

/**
 * Bulk sync for a list of exams (used by getTeacherExams and the background
 * scheduler) — one aggregation pass instead of N queries.
 */
export async function syncExamStatuses(exams) {
  const candidateIds = exams
    .filter(e => TIME_DERIVED_STATUSES.has(e.status) || GRADING_ELIGIBLE_STATUSES.has(e.status))
    .map(e => e._id);

  if (candidateIds.length === 0) return exams;

  const now = new Date();
  // Only closed exams need submission counts to resolve expired / grading / graded
  const closedCandidateIds = exams
    .filter(e => (TIME_DERIVED_STATUSES.has(e.status) || GRADING_ELIGIBLE_STATUSES.has(e.status)) && now > new Date(e.availableUntil))
    .map(e => e._id);

  let countsByExamId = new Map();
  if (closedCandidateIds.length > 0) {
    const submissionCounts = await Submission.aggregate([
      { $match: { examId: { $in: closedCandidateIds } } },
      {
        $group: {
          _id: "$examId",
          total: { $sum: 1 },
          needsReview: { $sum: { $cond: ["$needsReview", 1, 0] } },
        },
      },
    ]);
    countsByExamId = new Map(submissionCounts.map(c => [String(c._id), c]));
  }

  const bulkOps = [];
  const now = new Date();

  for (const exam of exams) {
    if (!candidateIds.some(id => String(id) === String(exam._id))) continue;

    const counts = countsByExamId.get(String(exam._id)) || { total: 0, needsReview: 0 };
    const next = deriveExamStatus(
      exam,
      { totalSubmissions: counts.total, needsReviewCount: counts.needsReview },
      now
    );

    if (next !== exam.status) {
      const timestampField = transitionTimestampField(next);
      const update = { status: next };
      if (timestampField) update[timestampField] = now;

      bulkOps.push({
        updateOne: { filter: { _id: exam._id }, update: { $set: update } },
      });

      // Reflect the change on the in-memory objects too, so the caller's
      // response is correct without a re-fetch.
      exam.status = next;
      if (timestampField) exam[timestampField] = now;
    }
  }

  if (bulkOps.length > 0) {
    await Exam.bulkWrite(bulkOps);
  }

  return exams;
}

function transitionTimestampField(nextStatus) {
  return {
    expired: "expiredAt",
    grading: "gradingStartedAt",
    graded: "gradedAt",
  }[nextStatus];
}

function applyTransitionTimestamp(examDoc, nextStatus) {
  const field = transitionTimestampField(nextStatus);
  if (field) examDoc[field] = new Date();
}

/**
 * Re-derive a single exam's status right after a submission is graded —
 * called at the end of gradeSubmission so "grading" can advance to "graded"
 * as soon as the last item needing manual review is cleared, without
 * waiting for the next scheduled sync.
 */
export async function recheckGradingCompletion(examId) {
  return syncSingleExamStatus(examId);
}