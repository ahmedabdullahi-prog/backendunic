import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  submissionFind: vi.fn(),
  submissionFindOne: vi.fn(),
  appealsFind: vi.fn(),
}));

vi.mock("../model/Submission.js", () => ({
  default: {
    find: mocks.submissionFind,
    findOne: mocks.submissionFindOne,
  },
}));
vi.mock("../model/Exam.js", () => ({ default: {} }));
vi.mock("../model/GradeAppeal.js", () => ({ default: { find: mocks.appealsFind } }));

import { getMySubmissionResult } from "../controller/StudentResultController.js";

const studentId = "507f1f77bcf86cd799439031";
const otherStudentId = "507f1f77bcf86cd799439032";
const submissionId = "507f1f77bcf86cd799439033";
const examId = "507f1f77bcf86cd799439034";
const questionId = "507f1f77bcf86cd799439035";

function invoke(userId) {
  return new Promise((resolve, reject) => {
    getMySubmissionResult(
      { params: { submissionId }, user: { _id: userId } },
      { json: resolve },
      reject,
    );
  });
}

function setDetailSubmission(result) {
  mocks.submissionFindOne.mockReturnValue({
    populate: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(result),
  });
  mocks.appealsFind.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue([]),
  });
}

describe("published student result access", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the immutable design and feedback only for the authenticated student's published result", async () => {
    const designSnapshot = {
      width: 900,
      height: 700,
      pages: [{ title: "Poster", canvas_json: '{"objects":[{"type":"textbox","text":"Submitted"}]}' }],
    };
    setDetailSubmission({
      _id: submissionId,
      studentId,
      status: "published",
      resultsVisible: true,
      totalScore: 4,
      submittedAt: new Date(),
      publishedAt: new Date(),
      answers: [{
        questionId,
        type: "design_lab",
        answer: { designId: "507f1f77bcf86cd799439036" },
        designSnapshot,
        autoScore: 0,
        finalScore: 4,
        teacherFeedback: "Strong poster.",
        privateNotes: "Internal note",
        aiSuggestions: { private: true },
      }],
      examId: {
        _id: examId,
        title: "Design exam",
        duration: 30,
        questions: [{
          _id: questionId,
          type: "design_lab",
          question: "Create a poster",
          marks: 5,
        }],
      },
    });

    const response = await invoke(studentId);
    expect(mocks.submissionFindOne).toHaveBeenCalledWith({
      _id: submissionId,
      studentId,
      resultsVisible: true,
      status: "published",
    });
    expect(response.data.submission.answers[0].designSnapshot).toEqual(designSnapshot);
    expect(response.data.submission.answers[0].teacherFeedback).toBe("Strong poster.");
    expect(response.data.submission.answers[0]).not.toHaveProperty("privateNotes");
    expect(response.data.submission.answers[0]).not.toHaveProperty("aiSuggestions");
  });

  it("does not return a published submission belonging to another student", async () => {
    setDetailSubmission(null);
    await expect(invoke(otherStudentId)).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.submissionFindOne).toHaveBeenCalledWith(expect.objectContaining({
      studentId: otherStudentId,
      resultsVisible: true,
      status: "published",
    }));
  });
});
