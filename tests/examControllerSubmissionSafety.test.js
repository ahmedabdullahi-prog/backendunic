import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  submissionFindOneAndUpdate: vi.fn(),
  normalizeAnswers: vi.fn(),
  autoGradeSubmission: vi.fn(),
  attachDesignSnapshots: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({
  default: { findById: mocks.examFindById },
}));
vi.mock("../model/ExamLaunchToken.js", () => ({ default: { updateMany: vi.fn() } }));
vi.mock("../model/Submission.js", () => ({
  default: {
    findOne: mocks.submissionFindOne,
    findOneAndUpdate: mocks.submissionFindOneAndUpdate,
  },
}));
vi.mock("../services/grading.service.js", () => ({ autoGradeSubmission: mocks.autoGradeSubmission }));
vi.mock("../services/Examlifecycle.service.js", () => ({
  syncExamStatuses: vi.fn(),
  syncSingleExamStatus: vi.fn(),
  recheckGradingCompletion: vi.fn(),
}));
vi.mock("../model/class.js", () => ({ default: {} }));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
}));
vi.mock("../services/examDeadline.service.js", () => ({ finalizeExpiredSubmission: vi.fn() }));
vi.mock("../services/examSessionStatus.service.js", () => ({ getStudentExamSessionStatus: vi.fn() }));
vi.mock("../services/DockerService.js", () => ({ stopExamSessions: vi.fn() }));
vi.mock("../services/examAnswerValidation.service.js", () => ({
  normalizeStudentExamAnswers: mocks.normalizeAnswers,
}));
vi.mock("../utils/linuxTerminal.js", () => ({ validateLinuxTerminalQuestions: vi.fn() }));
vi.mock("../services/examDesignSnapshot.service.js", () => ({
  attachDesignSnapshots: mocks.attachDesignSnapshots,
}));
vi.mock("../utils/sebCheck.js", () => ({ assertSebIfRequired: vi.fn() }));
vi.mock("../utils/Sebconfig.js", () => ({ buildSebPlist: vi.fn() }));

import { logCheating, submitExam } from "../controller/ExamController.js";

const examId = "507f1f77bcf86cd799439013";
const studentId = "507f1f77bcf86cd799439014";

function response() {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  };
}

function invokeController(handler, req) {
  const res = response();
  const completed = new Promise((resolve, reject) => {
    res.json.mockImplementation((body) => {
      resolve(body);
      return res;
    });
    handler(req, res, reject);
  });
  return completed.then((body) => ({ body, res }));
}

describe("exam submission and violation transitions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.examFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue({ security: { recordViolations: true } }),
    });
  });

  it("records a genuine violation only while the attempt is in progress", async () => {
    mocks.submissionFindOne.mockResolvedValue({ _id: "submission-1", status: "in-progress" });
    mocks.submissionFindOneAndUpdate.mockResolvedValue({ _id: "submission-1" });
    const { body } = await invokeController(logCheating, {
      params: { examId },
      user: { _id: studentId },
      body: { action: "tab_switch" },
    });

    expect(mocks.submissionFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "in-progress" }),
      expect.objectContaining({ $push: expect.objectContaining({ cheatingLogs: expect.any(Object) }) }),
      expect.any(Object),
    );
    expect(body).toEqual(expect.objectContaining({ recorded: true }));
  });

  it("does not record a violation after submission", async () => {
    mocks.submissionFindOne.mockResolvedValue({ _id: "submission-1", status: "manual-review" });
    const { body } = await invokeController(logCheating, {
      params: { examId },
      user: { _id: studentId },
      body: { action: "exit_fullscreen" },
    });

    expect(mocks.submissionFindOneAndUpdate).not.toHaveBeenCalled();
    expect(body).toEqual(expect.objectContaining({ recorded: false }));
  });

  it("returns the existing attempt on a repeated submit request", async () => {
    const finalized = { _id: "submission-1", status: "manual-review" };
    mocks.submissionFindOne.mockResolvedValue(finalized);
    const { body, res } = await invokeController(submitExam, {
      params: { examId },
      user: { _id: studentId },
      body: { answers: [] },
    });

    expect(mocks.submissionFindOneAndUpdate).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(body).toEqual(expect.objectContaining({
      data: { submission: finalized, duplicate: true },
    }));
  });

  it("persists every filename-keyed web project file in the finalized submission", async () => {
    const sourceFiles = {
      "index.html": "<!doctype html><h1>Somali</h1>",
      "main.css": "body { background: red; }",
      "script.js": "document.title = 'Somali';",
    };
    const answer = {
      questionId: "507f1f77bcf86cd799439015",
      type: "lab",
      answer: { langId: "css", code: sourceFiles["main.css"], codes: sourceFiles },
    };
    const exam = {
      _id: examId,
      security: { recordViolations: true },
      questions: { id: () => ({ marks: 10 }) },
    };
    const activeAttempt = {
      _id: "submission-1",
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
      cheatingLogs: [],
      flags: [],
    };
    const finalized = { ...activeAttempt, status: "manual-review", answers: [answer] };
    mocks.examFindById.mockReturnValue({ select: vi.fn().mockResolvedValue(exam) });
    mocks.submissionFindOne.mockResolvedValue(activeAttempt);
    mocks.normalizeAnswers.mockReturnValue([answer]);
    mocks.attachDesignSnapshots.mockImplementation(async (_exam, _student, answers) => answers);
    mocks.autoGradeSubmission.mockReturnValue({
      processedAnswers: [answer],
      totalAutoScore: 0,
      totalMaxMarks: 10,
      status: "manual-review",
      needsReview: true,
    });
    mocks.submissionFindOneAndUpdate.mockResolvedValue(finalized);

    const { body } = await invokeController(submitExam, {
      params: { examId },
      user: { _id: studentId },
      body: { answers: [answer], clientRevision: 1 },
    });

    expect(mocks.normalizeAnswers).toHaveBeenCalledWith(exam, [answer]);
    expect(mocks.autoGradeSubmission).toHaveBeenCalledWith(exam, [answer]);
    const update = mocks.submissionFindOneAndUpdate.mock.calls[0][1].$set;
    expect(update.answers[0].answer.codes).toEqual(sourceFiles);
    expect(body.data.submission.answers[0].answer.codes).toEqual(sourceFiles);
  });
});
