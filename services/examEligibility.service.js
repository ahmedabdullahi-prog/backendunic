import Class from "../model/class.js";
import { AppError } from "../utils/AppError.js";
import { syncSingleExamStatus } from "./Examlifecycle.service.js";

export const STUDENT_ENTERABLE_STATUSES = ["published", "scheduled", "active"];

export async function assertStudentCanAccessExam(user, exam) {
  if (!user || user.role !== "student" || user.status !== "active") {
    throw new AppError("An active student account is required for this exam.", 403);
  }

  const examClass = exam?.classId?.status
    ? exam.classId
    : await Class.findById(exam?.classId).select("status").lean();
  if (!examClass || examClass.status !== "active") {
    throw new AppError("This exam's class is not currently available.", 403);
  }

}

export async function assertExamCurrentlyEnterable(exam, now = new Date()) {
  await syncSingleExamStatus(exam);

  if (!STUDENT_ENTERABLE_STATUSES.includes(exam.status)) {
    throw new AppError(
      exam.status === "paused"
        ? "This exam is currently paused by your instructor."
        : "This exam is not currently available.",
      403,
    );
  }

  if (now < new Date(exam.availableFrom) || now > new Date(exam.availableUntil)) {
    throw new AppError("This exam is not currently open.", 403);
  }
}
