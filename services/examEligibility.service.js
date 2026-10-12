import Class from "../model/class.js";
import UniversityStudent from "../model/UniversityStudent.js";
import { AppError } from "../utils/AppError.js";
import { syncSingleExamStatus } from "./Examlifecycle.service.js";

export const STUDENT_ENTERABLE_STATUSES = ["published", "scheduled", "active"];

export async function resolveStudentRecord(user) {
  if (!user) return null;

  const filter = {};
  if (user.registryId && user.registryModel === "UniversityStudent") {
    filter.registryId = user.registryId;
  } else if (user._id) {
    filter.userId = user._id;
  }

  let student = await UniversityStudent.findOne(filter).select("_id").lean();
  if (!student && user._id) {
    student = await UniversityStudent.findOne({ userId: user._id }).select("_id").lean();
  }
  if (!student && user.registryId) {
    student = await UniversityStudent.findOne({ registryId: user.registryId }).select("_id").lean();
  }

  return student;
}

export async function assertStudentEnrolledInExam(user, exam) {
  if (!user || user.role !== "student" || user.status !== "active") {
    throw new AppError("An active student account is required for this exam.", 403);
  }

  const student = await resolveStudentRecord(user);
  if (!student) {
    throw new AppError("You are not enrolled in this exam's class.", 403);
  }

  const examClass = exam?.classId?.students
    ? exam.classId
    : await Class.findById(exam?.classId).select("students status").lean();

  if (
    !examClass ||
    examClass.status !== "active" ||
    !(examClass.students || []).some((studentId) => String(studentId) === String(student._id))
  ) {
    throw new AppError("You are not enrolled in this exam's class.", 403);
  }

  return student;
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
