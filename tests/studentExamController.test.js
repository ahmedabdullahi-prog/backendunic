import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  classFind,
  examFind,
  examFindById,
  submissionFind,
  submissionFindOne,
  resolveStudentRecord,
  assertStudentEnrolledInExam,
  isExamClassEnrollmentRequired,
  syncExamStatuses,
  syncSingleExamStatus,
} = vi.hoisted(() => ({
  classFind: vi.fn(),
  examFind: vi.fn(),
  examFindById: vi.fn(),
  submissionFind: vi.fn(),
  submissionFindOne: vi.fn(),
  resolveStudentRecord: vi.fn(),
  assertStudentEnrolledInExam: vi.fn(),
  isExamClassEnrollmentRequired: vi.fn(),
  syncExamStatuses: vi.fn(),
  syncSingleExamStatus: vi.fn(),
}));

vi.mock("../model/class.js", () => ({ default: { find: classFind } }));
vi.mock("../model/Exam.js", () => ({
  default: { find: examFind, findById: examFindById },
}));
vi.mock("../model/Submission.js", () => ({
  default: { find: submissionFind, findOne: submissionFindOne },
}));
vi.mock("../services/examEligibility.service.js", () => ({
  resolveStudentRecord,
  assertStudentEnrolledInExam,
  isExamClassEnrollmentRequired,
}));
vi.mock("../services/Examlifecycle.service.js", () => ({
  syncExamStatuses,
  syncSingleExamStatus,
}));

const { getStudentExamDetails, getStudentExams } =
  await import("../controller/StudentExamController.js");

const student = { _id: "student-1", role: "student", status: "active" };
const date = (offset) => new Date(Date.now() + offset);
const exam = {
  _id: "507f1f77bcf86cd799439011",
  title: "Midterm",
  instructions: "Read each question carefully.",
  availableFrom: date(-60_000),
  availableUntil: date(3_600_000),
  timeLimit: 45,
  status: "active",
  security: { sebRequired: false, fullscreenRequired: true },
  token: "MUST-NOT-LEAK",
};

function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const res = {
      set: (name, value) => { headers[name] = value; return res; },
      status: (statusCode) => {
        res.statusCode = statusCode;
        return res;
      },
      json: (body) => resolve({ headers, statusCode: res.statusCode, body }),
    };
    handler(req, res, reject);
  });
}

describe("student exam discovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveStudentRecord.mockResolvedValue({ _id: "university-student-1" });
    isExamClassEnrollmentRequired.mockReturnValue(true);
    classFind.mockReturnValue({
      select: () => ({ lean: async () => [{ _id: "class-1" }] }),
    });
    const examQuery = {
      sort: () => examQuery,
      select: async () => [exam],
    };
    examFind.mockReturnValue(examQuery);
    submissionFind.mockReturnValue({
      select: () => ({ lean: async () => [] }),
    });
    syncExamStatuses.mockResolvedValue([exam]);
    syncSingleExamStatus.mockResolvedValue(exam);
    assertStudentEnrolledInExam.mockResolvedValue({ _id: "university-student-1" });
  });

  it("returns only student-safe exams enrolled through an active class", async () => {
    const result = await invoke(getStudentExams, { user: student });
    expect(result.statusCode).toBe(200);
    expect(result.headers["Cache-Control"]).toBe("no-store");
    expect(classFind).toHaveBeenCalledWith({
      students: "university-student-1",
      status: "active",
    });
    expect(examFind).toHaveBeenCalledWith({
      classId: { $in: ["class-1"] },
      status: { $ne: "draft" },
    });
    expect(result.body.data.exams[0]).toMatchObject({
      id: exam._id,
      title: exam.title,
      instructions: exam.instructions,
      duration: 45,
      status: "available",
      canStart: true,
      canUseExamGuard: true,
    });
    expect(JSON.stringify(result.body)).not.toContain("MUST-NOT-LEAK");
  });

  it("returns no exams when the student has no enrolled student record", async () => {
    resolveStudentRecord.mockResolvedValueOnce(null);
    const result = await invoke(getStudentExams, { user: student });
    expect(result.body.data.exams).toEqual([]);
    expect(classFind).not.toHaveBeenCalled();
  });

  it("lists exams from active classes without requiring a roster link when enforcement is disabled", async () => {
    isExamClassEnrollmentRequired.mockReturnValue(false);
    classFind.mockReturnValue({
      select: () => ({ lean: async () => [{ _id: "class-1" }, { _id: "class-2" }] }),
    });

    const result = await invoke(getStudentExams, { user: student });

    expect(result.statusCode).toBe(200);
    expect(resolveStudentRecord).not.toHaveBeenCalled();
    expect(classFind).toHaveBeenCalledWith({ status: "active" });
    expect(examFind).toHaveBeenCalledWith({
      classId: { $in: ["class-1", "class-2"] },
      status: { $ne: "draft" },
    });
    expect(result.body.data.exams[0].canStart).toBe(true);
  });

  it("rejects non-student accounts from exam discovery", async () => {
    await expect(invoke(getStudentExams, {
      user: { ...student, role: "teacher" },
    })).rejects.toMatchObject({ statusCode: 403 });
    expect(resolveStudentRecord).not.toHaveBeenCalled();
  });

  it("reports an existing attempt for resume and blocks submitted attempts", async () => {
    submissionFind.mockReturnValueOnce({
      select: () => ({
        lean: async () => [{
          examId: exam._id,
          status: "in-progress",
          sessionEndsAt: date(1_800_000),
        }],
      }),
    });
    const active = await invoke(getStudentExams, { user: student });
    expect(active.body.data.exams[0]).toMatchObject({
      status: "in-progress",
      canStart: true,
      attemptStatus: "in-progress",
    });

    submissionFind.mockReturnValueOnce({
      select: () => ({
        lean: async () => [{ examId: exam._id, status: "submitted" }],
      }),
    });
    const submitted = await invoke(getStudentExams, { user: student });
    expect(submitted.body.data.exams[0]).toMatchObject({
      status: "submitted",
      canStart: false,
      canUseExamGuard: false,
    });
  });

  it("returns enrolled exam details and blocks SEB exams from ExamGuard", async () => {
    const sebExam = {
      ...exam,
      security: { ...exam.security, sebRequired: true },
      classId: { students: ["university-student-1"], status: "active" },
    };
    examFindById.mockReturnValue({
      populate: async () => sebExam,
    });
    submissionFindOne.mockReturnValue({
      select: () => ({ lean: async () => null }),
    });
    syncSingleExamStatus.mockResolvedValue(sebExam);
    const result = await invoke(getStudentExamDetails, {
      params: { examId: exam._id },
      user: student,
    });
    expect(assertStudentEnrolledInExam).toHaveBeenCalledWith(student, sebExam);
    expect(result.body.data.exam).toMatchObject({
      title: exam.title,
      instructions: exam.instructions,
      canStart: true,
      canUseExamGuard: false,
      sebRequired: true,
    });
    expect(JSON.stringify(result.body)).not.toContain("MUST-NOT-LEAK");
  });

  it("blocks ExamGuard launch when microphone monitoring is required", async () => {
    const microphoneExam = {
      ...exam,
      security: { ...exam.security, microphoneRequired: true },
      classId: { students: ["university-student-1"], status: "active" },
    };
    examFindById.mockReturnValue({
      populate: async () => microphoneExam,
    });
    submissionFindOne.mockReturnValue({
      select: () => ({ lean: async () => null }),
    });
    syncSingleExamStatus.mockResolvedValue(microphoneExam);
    const result = await invoke(getStudentExamDetails, {
      params: { examId: exam._id },
      user: student,
    });
    expect(result.body.data.exam.canStart).toBe(true);
    expect(result.body.data.exam.canUseExamGuard).toBe(false);
    expect(result.body.data.exam.security.microphoneRequired).toBe(true);
  });

  it("rejects malformed exam ids before querying", async () => {
    await expect(invoke(getStudentExamDetails, {
      params: { examId: "not-an-object-id" },
      user: student,
    })).rejects.toMatchObject({ statusCode: 400 });
    expect(examFindById).not.toHaveBeenCalled();
  });
});
