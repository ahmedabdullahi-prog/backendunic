import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  examFindById,
  submissionFindOne,
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
  finalizeExpiredSubmission,
} = vi.hoisted(() => ({
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
  finalizeExpiredSubmission: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findById: examFindById } }));
vi.mock("../model/Submission.js", () => ({ default: { findOne: submissionFindOne } }));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
}));
vi.mock("../services/examDeadline.service.js", () => ({ finalizeExpiredSubmission }));

const { getStudentExamSessionStatus } =
  await import("../services/examSessionStatus.service.js");

const examId = "507f1f77bcf86cd799439011";
const user = { _id: "507f191e810c19729de860ea", role: "student", status: "active" };
const exam = {
  _id: examId,
  classId: { status: "active", students: [] },
  security: { sebRequired: false },
};
const request = {
  headers: {},
  protocol: "https",
  get: () => "api.example.test",
  user,
};

function examQuery(result = exam) {
  return {
    select: vi.fn().mockReturnThis(),
    populate: vi.fn().mockResolvedValue(result),
  };
}

describe("getStudentExamSessionStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    examFindById.mockReturnValue(examQuery());
    assertStudentCanAccessExam.mockResolvedValue(true);
    assertExamCurrentlyEnterable.mockResolvedValue(undefined);
  });

  it("returns not-started without creating an attempt", async () => {
    submissionFindOne.mockResolvedValue(null);
    const now = new Date("2026-01-01T00:00:00.000Z");

    const result = await getStudentExamSessionStatus({ examId, user, request, now });

    expect(assertStudentCanAccessExam).toHaveBeenCalledWith(user, exam);
    expect(result).toEqual({
      examId,
      status: "not-started",
      sessionEndsAt: null,
      submittedAt: null,
      answerRevision: 0,
      serverTime: now.toISOString(),
    });
    expect(assertExamCurrentlyEnterable).toHaveBeenCalledWith(exam, now);
    expect(submissionFindOne).toHaveBeenCalledWith({ examId, studentId: user._id });
  });

  it("returns only status and deadline for an active owned attempt", async () => {
    const deadline = new Date("2026-01-01T01:00:00.000Z");
    submissionFindOne.mockResolvedValue({
      status: "in-progress",
      sessionEndsAt: deadline,
      answerRevision: 6,
      answers: [{ answer: "private student answer" }],
    });
    const now = new Date("2026-01-01T00:30:00.000Z");

    const result = await getStudentExamSessionStatus({ examId, user, request, now });

    expect(result).toEqual({
      examId,
      status: "in-progress",
      sessionEndsAt: deadline.toISOString(),
      submittedAt: null,
      answerRevision: 6,
      serverTime: now.toISOString(),
    });
    expect(JSON.stringify(result)).not.toContain("private student answer");
    expect(assertExamCurrentlyEnterable).toHaveBeenCalledWith(exam, now);
  });

  it("finalizes an expired attempt from persisted answers and reports its final status", async () => {
    const expiredSubmission = {
      _id: "507f1f77bcf86cd799439012",
      status: "in-progress",
      sessionEndsAt: new Date("2025-12-31T23:59:00.000Z"),
      answerRevision: 2,
    };
    submissionFindOne
      .mockResolvedValueOnce(expiredSubmission)
      .mockResolvedValueOnce({
        status: "manual-review",
        sessionEndsAt: expiredSubmission.sessionEndsAt,
        submittedAt: new Date("2026-01-01T00:00:00.000Z"),
        answerRevision: 2,
        totalScore: 100,
      });
    const now = new Date("2026-01-01T00:00:00.000Z");

    const result = await getStudentExamSessionStatus({ examId, user, request, now });

    expect(finalizeExpiredSubmission).toHaveBeenCalledWith({
      exam,
      submissionId: expiredSubmission._id,
      examId,
      studentId: user._id,
      now: expect.any(Function),
    });
    expect(result.status).toBe("manual-review");
    expect(result).not.toHaveProperty("totalScore");
    expect(assertExamCurrentlyEnterable).not.toHaveBeenCalled();
  });

  it("rejects SEB-required exams and does not inspect or create a session", async () => {
    examFindById.mockReturnValue(examQuery({
      ...exam,
      security: { sebRequired: true },
      sebConfigKey: "server-only-key",
    }));

    await expect(
      getStudentExamSessionStatus({ examId, user, request }),
    ).rejects.toMatchObject({ statusCode: 428 });
    expect(submissionFindOne).not.toHaveBeenCalled();
  });
});
