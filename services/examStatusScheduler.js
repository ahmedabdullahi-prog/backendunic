// backend/services/examStatusScheduler.js
//
// Belt-and-suspenders background sync. getTeacherExams already syncs on
// every read, so the dashboard is always correct the moment a teacher looks
// at it — but without this, an exam sitting untouched wouldn't flip from
// "active" to "expired"/"grading" until someone happened to load the page.
// This keeps things accurate for anything reading exam.status directly
// (analytics jobs, notifications, student-facing displays, etc).
//
// Wire this up once in your server entrypoint:
//
//   import { startExamStatusScheduler } from "./services/examStatusScheduler.js";
//   startExamStatusScheduler();
//
import Exam from "../model/Exam.js";
import { syncExamStatuses } from "./examLifecycle.service.js";

const SYNC_INTERVAL_MS = 60 * 1000; // once a minute is plenty for exam-length windows

let intervalHandle = null;

async function runSyncPass() {
  try {
    const activeishExams = await Exam.find({
      status: { $in: ["published", "scheduled", "active", "expired", "grading"] },
    });
    if (activeishExams.length > 0) {
      await syncExamStatuses(activeishExams);
    }
  } catch (err) {
    // Never let a bad sync pass crash the process — log and try again next tick.
    console.error("[examStatusScheduler] sync pass failed:", err);
  }
}

export function startExamStatusScheduler() {
  if (intervalHandle) return; // idempotent — safe to call once at boot
  runSyncPass(); // run immediately on boot too, don't wait a full minute
  intervalHandle = setInterval(runSyncPass, SYNC_INTERVAL_MS);
}

export function stopExamStatusScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}