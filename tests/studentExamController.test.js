import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  classFind,
  examFind,
  examFindById,
  submissionFind,
  submissionFindOne,
  assertStudentCanAccessExam,
  syncExamStatuses,
  syncSingleExamStatus,
} = vi.hoisted(() => ({
  classFind: vi.fn(),
  examFind: vi.fn(),
  examFindById: vi.fn(),
  submissionFind: vi.fn(),
  submissionFindOne: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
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
  assertStudentCanAccessExam,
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
    classFind.mockReturnValue({
      select: () => ({ lean: async () => [{ _id: "class-1" }] }),
    });
    const examQuery = {
      sort: () => examQuery,
      select: () => examQuery,
      populate: async () => [exam],
    };
    examFind.mockReturnValue(examQuery);
    submissionFind.mockReturnValue({
      select: () => ({ lean: async () => [] }),
    });
    syncExamStatuses.mockResolvedValue([exam]);
    syncSingleExamStatus.mockResolvedValue(exam);
    assertStudentCanAccessExam.mockResolvedValue(true);
  });

  it("returns student-safe exams from active classes without filtering by roster", async () => {
    const result = await invoke(getStudentExams, { user: student });
    expect(result.statusCode).toBe(200);
    expect(result.headers["Cache-Control"]).toBe("no-store");
    expect(classFind).toHaveBeenCalledWith({ status: "active" });
    expect(examFind).toHaveBeenCalledWith({
      classId: { $in: ["class-1"] },
      status: { $ne: "draft" },
    });
    expect(result.body.data.exams[0]).toMatchObject({
      id: exam._id,
      title: exam.title,
      description: exam.instructions,
      instructions: exam.instructions,
      duration: 45,
      status: "available",
      canStart: true,
      canStartInBrowser: true,
    });
    expect(JSON.stringify(result.body)).not.toContain("MUST-NOT-LEAK");
  });

  it("rejects non-student accounts from exam discovery", async () => {
    await expect(invoke(getStudentExams, {
      user: { ...student, role: "teacher" },
    })).rejects.toMatchObject({ statusCode: 403 });
    expect(classFind).not.toHaveBeenCalled();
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
      canStartInBrowser: false,
    });
  });

  it("exposes a results action only when this student's results are published", async () => {
    submissionFind.mockReturnValueOnce({
      select: () => ({
        lean: async () => [{
          examId: exam._id,
          status: "published",
          resultsVisible: true,
        }],
      }),
    });
    const result = await invoke(getStudentExams, { user: student });
    expect(result.body.data.exams[0]).toMatchObject({
      status: "submitted",
      resultsAvailable: true,
    });
  });

  it("returns exam details regardless of roster membership and keeps SEB-only exams off the Chrome launch path", async () => {
    const sebExam = {
      ...exam,
      security: { ...exam.security, sebRequired: true },
      classId: { students: [], status: "active" },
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
    expect(assertStudentCanAccessExam).toHaveBeenCalledWith(student, sebExam);
    expect(result.body.data.exam).toMatchObject({
      title: exam.title,
      instructions: exam.instructions,
      canStart: true,
      canStartInBrowser: false,
      sebRequired: true,
    });
    expect(JSON.stringify(result.body)).not.toContain("MUST-NOT-LEAK");
  });

  it("allows browser launch when explicitly configured microphone monitoring is required", async () => {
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
    expect(result.body.data.exam.canStartInBrowser).toBe(true);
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
