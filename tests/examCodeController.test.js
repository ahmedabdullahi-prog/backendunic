import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  examFindById,
  submissionFindOne,
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
  runCode,
} = vi.hoisted(() => ({
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
  runCode: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findById: examFindById } }));
vi.mock("../model/Submission.js", () => ({ default: { findOne: submissionFindOne } }));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
}));
vi.mock("../services/CodeRunnerService.js", () => ({
  runCode,
  SUPPORTED_LANGUAGES: ["python", "javascript", "c", "cpp", "csharp"],
}));

const { runStudentExamCode } = await import("../controller/ExamCodeController.js");

const questionId = "507f1f77bcf86cd799439012";
const exam = {
  _id: "507f1f77bcf86cd799439011",
  security: { sebRequired: false },
  questions: {
    id: vi.fn(() => ({ type: "lab", allowedLanguages: ["python"] })),
  },
};

function invoke(req) {
  return new Promise((resolve, reject) => {
    const res = {
      status: (statusCode) => ({
        json: (body) => resolve({ statusCode, body }),
      }),
    };
    runStudentExamCode(req, res, reject);
  });
}

function request(overrides = {}) {
  return {
    params: { examId: exam._id, questionId },
    body: { language: "python", code: "print(42)", stdin: "" },
    user: { _id: "student-1", role: "student", status: "active" },
    headers: { "user-agent": "ExamGuard" },
    ...overrides,
  };
}

describe("ExamGuard code execution authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    exam.security.sebRequired = false;
    examFindById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(exam),
    });
    submissionFindOne.mockResolvedValue({
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
    });
    assertExamCurrentlyEnterable.mockResolvedValue(undefined);
    assertStudentCanAccessExam.mockResolvedValue(undefined);
    runCode.mockResolvedValue({
      ok: true,
      output: "42",
      exitCode: 0,
      executionTime: 8,
      timedOut: false,
    });
  });

  it("authorizes the active enrolled attempt and returns bounded output", async () => {
    const result = await invoke(request());
    expect(result.statusCode).toBe(200);
    expect(result.body.data.output).toBe("42");
    expect(runCode).toHaveBeenCalledWith("python", "print(42)", "");
    expect(submissionFindOne).toHaveBeenCalledWith({
      examId: exam._id,
      studentId: "student-1",
    });
  });

  it("rejects a language not enabled on the coding question", async () => {
    await expect(invoke(request({
      body: { language: "javascript", code: "console.log(42)" },
    }))).rejects.toMatchObject({ statusCode: 403 });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("rejects attempts that are not active or have expired", async () => {
    submissionFindOne.mockResolvedValueOnce(null);
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 403 });
    submissionFindOne.mockResolvedValueOnce({
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() - 1),
    });
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 410 });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("rejects code execution for non-coding questions", async () => {
    exam.questions.id.mockReturnValueOnce({ type: "essay", allowedLanguages: [] });
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 403 });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("keeps Safe Exam Browser-required exams blocked in ExamGuard", async () => {
    exam.security.sebRequired = true;
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 428 });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("rechecks exam availability for every run without a roster requirement", async () => {
    assertExamCurrentlyEnterable.mockRejectedValueOnce(new Error("unavailable"));
    await expect(invoke(request())).rejects.toThrow("unavailable");
    const result = await invoke(request());
    expect(result.statusCode).toBe(200);
    expect(assertStudentCanAccessExam).toHaveBeenCalledWith(request().user, exam);
    expect(runCode).toHaveBeenCalledOnce();
  });
});
