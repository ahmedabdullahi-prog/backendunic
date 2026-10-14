import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  examFindOne: vi.fn(),
  submissionFindOne: vi.fn(),
  logGradingAction: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findOne: mocks.examFindOne } }));
vi.mock("../model/Submission.js", () => ({ default: { findOne: mocks.submissionFindOne } }));
vi.mock("../model/GradeAppeal.js", () => ({ default: {} }));
vi.mock("../services/grading.service.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, autoGradeSubmission: vi.fn() };
});
vi.mock("../services/ai-grading.service.js", () => ({
  getTeacherAiAssist: vi.fn(),
  generateStudentFeedback: vi.fn(),
}));
vi.mock("../services/results.service.js", () => ({ computeExamStats: vi.fn() }));
vi.mock("../services/grading-log.service.js", () => ({
  logGradingAction: mocks.logGradingAction,
  getSubmissionLogs: vi.fn(),
}));

import { getSubmissionDetail, saveGrading } from "../controller/GradingController.js";

const examId = "507f1f77bcf86cd799439021";
const submissionId = "507f1f77bcf86cd799439022";
const teacherId = "507f1f77bcf86cd799439023";
const questionA = "507f1f77bcf86cd799439024";
const questionB = "507f1f77bcf86cd799439025";

function invoke(req) {
  return new Promise((resolve, reject) => {
    saveGrading(req, { json: resolve }, reject);
  });
}

function createFixture() {
  const questions = [
    { _id: questionA, marks: 5 },
    { _id: questionB, marks: 3 },
  ];
  questions.id = (id) => questions.find((question) => String(question._id) === String(id)) || null;
  const submission = {
    _id: submissionId,
    examId,
    studentId: "507f1f77bcf86cd799439026",
    answers: [
      { questionId: questionA, autoScore: 2.5, manualScore: null, finalScore: 2.5 },
      { questionId: questionB, autoScore: 1, manualScore: null, finalScore: 1 },
    ],
    save: vi.fn(async () => submission),
  };
  mocks.examFindOne.mockResolvedValue({ _id: examId, teacherId, questions });
  mocks.submissionFindOne.mockResolvedValue(submission);
  return submission;
}

describe("teacher grading persistence", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses actual exam marks, saves feedback, and totals manual plus automatic scores", async () => {
    const submission = createFixture();
    const response = await invoke({
      params: { examId, subId: submissionId },
      user: { _id: teacherId },
      body: {
        answers: [
          {
            questionId: questionA,
            manualScore: 4,
            teacherFeedback: "Good use of layout.",
            maxMarks: 10000,
          },
          { questionId: questionB, manualScore: null, maxMarks: 10000 },
        ],
        finalize: false,
      },
    });

    expect(submission.answers[0]).toMatchObject({
      manualScore: 4,
      finalScore: 4,
      teacherFeedback: "Good use of layout.",
    });
    expect(submission.answers[1]).toMatchObject({ manualScore: null, finalScore: 1 });
    expect(submission.totalScore).toBe(5);
    expect(submission.totalMaxMarks).toBeUndefined();
    expect(submission.save).toHaveBeenCalledOnce();
    expect(response.data.submission).toBe(submission);

    const exam = await mocks.examFindOne.mock.results[0].value;
    mocks.submissionFindOne.mockReturnValue({
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(submission),
    });
    const reloaded = await new Promise((resolve, reject) => {
      getSubmissionDetail(
        { params: { examId, subId: submissionId }, user: { _id: teacherId } },
        { json: resolve },
        reject,
      );
    });
    expect(mocks.examFindOne).toHaveBeenCalledWith({ _id: examId, teacherId });
    expect(reloaded.data.submission.answers[0]).toMatchObject({
      manualScore: 4,
      teacherFeedback: "Good use of layout.",
    });
    expect(exam).toBeTruthy();
  });

  it("rejects out-of-range scores using server marks, not a client-supplied maximum", async () => {
    createFixture();
    await expect(invoke({
      params: { examId, subId: submissionId },
      user: { _id: teacherId },
      body: {
        answers: [{ questionId: questionA, manualScore: 6, maxMarks: 10000 }],
      },
    })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("does not partially mutate or log grades when a later score is invalid", async () => {
    const submission = createFixture();
    await expect(invoke({
      params: { examId, subId: submissionId },
      user: { _id: teacherId },
      body: {
        answers: [
          { questionId: questionA, manualScore: 4 },
          { questionId: questionB, manualScore: 4 },
        ],
      },
    })).rejects.toMatchObject({ statusCode: 400 });

    expect(submission.answers.map((answer) => answer.manualScore)).toEqual([null, null]);
    expect(submission.save).not.toHaveBeenCalled();
    expect(mocks.logGradingAction).not.toHaveBeenCalled();
  });

  it("rejects attempts to grade another exam question", async () => {
    createFixture();
    await expect(invoke({
      params: { examId, subId: submissionId },
      user: { _id: teacherId },
      body: {
        answers: [{ questionId: "507f1f77bcf86cd799439099", manualScore: 1 }],
      },
    })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("does not load or grade a submission for a teacher who does not own the exam", async () => {
    mocks.examFindOne.mockResolvedValue(null);
    await expect(invoke({
      params: { examId, subId: submissionId },
      user: { _id: "507f1f77bcf86cd799439099" },
      body: { answers: [{ questionId: questionA, manualScore: 1 }] },
    })).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.submissionFindOne).not.toHaveBeenCalled();
  });
});
