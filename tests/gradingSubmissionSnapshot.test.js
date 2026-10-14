import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  examFindOne: vi.fn(),
  submissionFindOne: vi.fn(),
  logGradingAction: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findOne: mocks.examFindOne } }));
vi.mock("../model/Submission.js", () => ({ default: { findOne: mocks.submissionFindOne } }));
vi.mock("../model/GradeAppeal.js", () => ({ default: {} }));
vi.mock("../services/grading.service.js", () => ({
  autoGradeSubmission: vi.fn(),
  computeFinalScores: vi.fn(),
}));
vi.mock("../services/ai-grading.service.js", () => ({
  getTeacherAiAssist: vi.fn(),
  generateStudentFeedback: vi.fn(),
}));
vi.mock("../services/results.service.js", () => ({ computeExamStats: vi.fn() }));
vi.mock("../services/grading-log.service.js", () => ({
  logGradingAction: mocks.logGradingAction,
  getSubmissionLogs: vi.fn(),
}));

import { getSubmissionDetail } from "../controller/GradingController.js";

const examId = "507f1f77bcf86cd799439011";
const submissionId = "507f1f77bcf86cd799439012";
const teacherId = "507f1f77bcf86cd799439013";
const questionId = "507f1f77bcf86cd799439014";

function invoke(req) {
  return new Promise((resolve, reject) => {
    const res = { json: resolve };
    getSubmissionDetail(req, res, reject);
  });
}

describe("teacher grading submission snapshot response", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the stored snapshot only after verifying exam ownership and submission association", async () => {
    const snapshot = {
      designId: "507f1f77bcf86cd799439015",
      pages: [{ id: "page-1", title: "Poster", canvas_json: '{"objects":[]}', sort_order: 0 }],
    };
    const questions = [{
      _id: questionId,
      type: "design_lab",
      question: "Create a poster",
      marks: 5,
    }, {
      _id: "507f1f77bcf86cd799439017",
      type: "lab",
      question: "Build a website",
      marks: 10,
    }];
    questions.id = (id) => questions.find((question) => String(question._id) === String(id)) || null;
    const exam = {
      _id: examId,
      teacherId,
      title: "Design assessment",
      duration: 30,
      questions,
    };
    const submission = {
      _id: submissionId,
      examId,
      studentId: { _id: "507f1f77bcf86cd799439016" },
      answers: [{
        questionId,
        type: "design_lab",
        answer: { designId: snapshot.designId },
        designSnapshot: snapshot,
      }, {
        questionId: "507f1f77bcf86cd799439017",
        type: "lab",
        answer: {
          langId: "css",
          code: "main.css source",
          codes: {
            "index.html": "<h1>Somali</h1>",
            "main.css": "body { background: red; }",
            "script.js": "start();",
          },
        },
      }],
    };
    mocks.examFindOne.mockResolvedValue(exam);
    mocks.submissionFindOne.mockReturnValue({
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(submission),
    });

    const response = await invoke({
      params: { examId, subId: submissionId },
      user: { _id: teacherId },
    });

    expect(mocks.examFindOne).toHaveBeenCalledWith({ _id: examId, teacherId });
    expect(mocks.submissionFindOne).toHaveBeenCalledWith({ _id: submissionId, examId });
    expect(response.data.submission.answers[0].designSnapshot).toEqual(snapshot);
    expect(response.data.submission.answers[1].answer.codes).toEqual({
      "index.html": "<h1>Somali</h1>",
      "main.css": "body { background: red; }",
      "script.js": "start();",
    });
    expect(mocks.logGradingAction).toHaveBeenCalledOnce();
  });

  it("does not query or return a submission for a teacher who does not own its exam", async () => {
    mocks.examFindOne.mockResolvedValue(null);

    await expect(invoke({
      params: { examId, subId: submissionId },
      user: { _id: "507f1f77bcf86cd799439099" },
    })).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.submissionFindOne).not.toHaveBeenCalled();
  });
});
