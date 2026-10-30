import { beforeEach, describe, expect, it, vi } from "vitest";

const { findOne, findOneAndUpdate, autoGradeSubmission } = vi.hoisted(() => ({
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  autoGradeSubmission: vi.fn(),
}));

vi.mock("../model/Submission.js", () => ({
  default: { findOne, findOneAndUpdate },
}));
vi.mock("../model/ExamLaunchToken.js", () => ({
  default: { updateMany: vi.fn().mockResolvedValue({ modifiedCount: 0 }) },
}));
vi.mock("../services/grading.service.js", () => ({
  autoGradeSubmission,
}));

const { finalizeExpiredSubmission } = await import("../services/examDeadline.service.js");

const query = (value) => ({ lean: async () => value });
const exam = { security: { recordViolations: true } };
const savedAnswers = [{ questionId: "q1", answer: "persisted answer" }];

describe("finalizeExpiredSubmission", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findOne.mockReturnValue(query({
      _id: "submission-1",
      status: "in-progress",
      sessionEndsAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2025-12-31T00:00:00.000Z"),
      answers: savedAnswers,
      cheatingLogs: [],
      flags: [],
    }));
    autoGradeSubmission.mockReturnValue({
      processedAnswers: [{ questionId: "q1", answer: "persisted answer", autoScore: 1 }],
      totalAutoScore: 1,
      totalMaxMarks: 1,
      status: "auto-graded",
      needsReview: false,
    });
    findOneAndUpdate.mockResolvedValue({ status: "auto-graded" });
  });

  it("atomically grades only persisted answers after the deadline", async () => {
    const persisted = await finalizeExpiredSubmission({
      exam,
      submissionId: "submission-1",
      examId: "exam-1",
      studentId: "student-1",
      now: () => new Date("2026-01-01T00:00:01.000Z"),
    });

    expect(persisted.status).toBe("auto-graded");
    expect(autoGradeSubmission).toHaveBeenCalledWith(exam, savedAnswers);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: "submission-1",
        examId: "exam-1",
        studentId: "student-1",
        status: "in-progress",
        sessionEndsAt: { $lte: expect.any(Date) },
      }),
      {
        $set: expect.objectContaining({
          answers: expect.any(Array),
          status: "auto-graded",
          submittedAt: expect.any(Date),
        }),
      },
      { returnDocument: "after", runValidators: true },
    );
  });

  it("does not grade an attempt whose deadline has not passed", async () => {
    findOne.mockReturnValue(query({
      status: "in-progress",
      sessionEndsAt: new Date("2030-01-01T00:00:00.000Z"),
      answers: savedAnswers,
    }));

    const result = await finalizeExpiredSubmission({
      exam,
      submissionId: "submission-1",
      examId: "exam-1",
      studentId: "student-1",
      now: () => new Date("2026-01-01T00:00:00.000Z"),
    });

    expect(result).toBeNull();
    expect(autoGradeSubmission).not.toHaveBeenCalled();
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("does not re-finalize a terminal submission", async () => {
    findOne.mockReturnValue(query({ status: "submitted" }));
    const result = await finalizeExpiredSubmission({
      exam,
      submissionId: "submission-1",
      examId: "exam-1",
      studentId: "student-1",
    });
    expect(result.status).toBe("submitted");
    expect(autoGradeSubmission).not.toHaveBeenCalled();
  });
});
