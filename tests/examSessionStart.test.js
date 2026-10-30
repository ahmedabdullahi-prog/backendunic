import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  examFindById,
  submissionFindOne,
  submissionFindOneAndUpdate,
  launchTokenFindOne,
  launchTokenFindOneAndUpdate,
  studentFindById,
  assertStudentCanAccessExam,
  syncSingleExamStatus,
  assertSebIfRequired,
} = vi.hoisted(() => ({
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  submissionFindOneAndUpdate: vi.fn(),
  launchTokenFindOne: vi.fn(),
  launchTokenFindOneAndUpdate: vi.fn(),
  studentFindById: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
  syncSingleExamStatus: vi.fn(),
  assertSebIfRequired: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findById: examFindById } }));
vi.mock("../model/Submission.js", () => ({
  default: { findOne: submissionFindOne, findOneAndUpdate: submissionFindOneAndUpdate },
}));
vi.mock("../model/User.js", () => ({ default: { findById: studentFindById } }));
vi.mock("../services/grading.service.js", () => ({ autoGradeSubmission: vi.fn() }));
vi.mock("../services/Examlifecycle.service.js", () => ({
  syncExamStatuses: vi.fn(),
  syncSingleExamStatus,
  recheckGradingCompletion: vi.fn(),
}));
vi.mock("../model/class.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../model/ExamLaunchToken.js", () => ({
  default: {
    findOne: launchTokenFindOne,
    findOneAndUpdate: launchTokenFindOneAndUpdate,
    create: vi.fn(),
    updateMany: vi.fn(),
  },
}));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam,
}));
vi.mock("../services/examDeadline.service.js", () => ({
  finalizeExpiredSubmission: vi.fn(),
}));
vi.mock("../services/examSessionStatus.service.js", () => ({
  getStudentExamSessionStatus: vi.fn(),
}));
vi.mock("../utils/Sebconfig.js", () => ({ buildSebPlist: vi.fn() }));
vi.mock("../utils/sebCheck.js", () => ({ assertSebIfRequired }));

const { startExamSession, autosaveExam } = await import("../controller/ExamController.js");
const examId = "507f1f77bcf86cd799439011";
const studentId = "507f191e810c19729de860ea";
const activeExam = {
  _id: examId,
  title: "Midterm",
  status: "active",
  availableFrom: new Date(Date.now() - 60_000),
  availableUntil: new Date(Date.now() + 3_600_000),
  timeLimit: 45,
  questions: [{ _id: "question-1", type: "essay", question: "Explain." }],
  security: { sebRequired: false, shuffleQuestions: false, shuffleAnswers: false },
  classId: { status: "active" },
};
const activeSubmission = {
  _id: "submission-1",
  status: "in-progress",
  questionOrder: ["question-1"],
  sessionEndsAt: new Date(Date.now() + 2_700_000),
  answers: [],
};

const invoke = () => new Promise((resolve, reject) => {
  const response = {
    status: () => response,
    json: resolve,
  };
  startExamSession({
    params: { examId },
    user: { _id: studentId, role: "student", status: "active" },
    headers: {},
    get: () => "localhost",
  }, response, reject);
});

const invokeAutosave = (body = { answers: [], clientRevision: 1 }) => new Promise((resolve, reject) => {
  const response = {
    status: () => response,
    json: resolve,
  };
  autosaveExam({
    params: { examId },
    body,
    user: { _id: studentId, role: "student", status: "active" },
    headers: {},
  }, response, reject);
});

describe("browser exam session creation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    activeExam.security.sebRequired = false;
    examFindById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(activeExam),
    });
    studentFindById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue({ name: "Student", universityId: "U-1" }),
    });
    assertStudentCanAccessExam.mockResolvedValue(undefined);
    assertSebIfRequired.mockResolvedValue(null);
    syncSingleExamStatus.mockResolvedValue(undefined);
    submissionFindOne.mockResolvedValue(null);
    submissionFindOneAndUpdate.mockResolvedValue(activeSubmission);
    launchTokenFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({ _id: "redeemed-token" }),
    });
  });

  it("creates the attempt atomically with a unique student/exam key", async () => {
    const result = await invoke();
    expect(submissionFindOneAndUpdate).toHaveBeenCalledWith(
      { examId, studentId },
      {
        $setOnInsert: expect.objectContaining({
          examId,
          studentId,
          status: "in-progress",
          startedAt: expect.any(Date),
          sessionEndsAt: expect.any(Date),
        }),
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, runValidators: true },
    );
    expect(result.data.submissionId).toBe("submission-1");
  });

  it("recovers the existing attempt when creation hits the unique index", async () => {
    submissionFindOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(activeSubmission);
    submissionFindOneAndUpdate
      .mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: 11000 }));

    const recovered = await invoke();
    expect(recovered.data.submissionId).toBe("submission-1");
    expect(submissionFindOneAndUpdate).toHaveBeenCalledOnce();
    expect(submissionFindOne).toHaveBeenCalledTimes(2);
  });

  it("binds an SEB launch key to the newly created authenticated attempt", async () => {
    const sebLaunch = {
      _id: "seb-launch-token-id",
      sebConfigKey: "a".repeat(64),
    };
    activeExam.security.sebRequired = true;
    assertSebIfRequired.mockResolvedValueOnce(sebLaunch);
    submissionFindOneAndUpdate
      .mockResolvedValueOnce(activeSubmission)
      .mockResolvedValueOnce({
        ...activeSubmission,
        sebConfigKey: sebLaunch.sebConfigKey,
        sebLaunchTokenId: sebLaunch._id,
      });
    launchTokenFindOneAndUpdate.mockResolvedValueOnce({ _id: sebLaunch._id });
    const result = await invoke();

    expect(result.data.submissionId).toBe("submission-1");
    expect(submissionFindOneAndUpdate).toHaveBeenNthCalledWith(
      1,
      { examId, studentId },
      {
        $setOnInsert: expect.objectContaining({
          sebConfigKey: sebLaunch.sebConfigKey,
          sebLaunchTokenId: sebLaunch._id,
        }),
      },
      expect.any(Object),
    );
    expect(submissionFindOneAndUpdate).toHaveBeenNthCalledWith(
      2,
      {
        _id: "submission-1",
        examId,
        studentId,
        status: "in-progress",
        sebLaunchTokenId: { $in: [null, sebLaunch._id] },
      },
      { $set: { sebConfigKey: sebLaunch.sebConfigKey, sebLaunchTokenId: sebLaunch._id } },
      expect.any(Object),
    );
    expect(launchTokenFindOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: sebLaunch._id,
        examId,
        studentId,
        usedAt: { $ne: null },
        $or: [{ submissionId: null }, { submissionId: "submission-1" }],
      },
      { $set: { submissionId: "submission-1", connectedAt: expect.any(Date) } },
      { returnDocument: "after", runValidators: true },
    );
    activeExam.security.sebRequired = false;
  });

  it("does not create a new attempt from a direct session URL without a redeemed launch token", async () => {
    launchTokenFindOne.mockReturnValueOnce({ select: vi.fn().mockResolvedValue(null) });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 403 });
    expect(submissionFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it("autosaves active answers with one atomic submission write and a server-side deadline filter", async () => {
    examFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue(activeExam),
    });
    submissionFindOneAndUpdate.mockResolvedValueOnce({ answerRevision: 1 });

    const result = await invokeAutosave();

    expect(result.data.answerRevision).toBe(1);
    expect(submissionFindOne).not.toHaveBeenCalled();
    expect(submissionFindOneAndUpdate).toHaveBeenCalledWith(
      {
        examId,
        studentId,
        status: "in-progress",
        $expr: { $gt: ["$sessionEndsAt", "$$NOW"] },
        $or: [
          { answerRevision: { $lt: 1 } },
          { answerRevision: { $exists: false } },
        ],
      },
      { $set: { answers: [], answerRevision: 1 } },
      { returnDocument: "after", runValidators: true },
    );
  });

  it("rejects stale autosaves without replacing a newer saved answer revision", async () => {
    examFindById.mockReturnValue({
      select: vi.fn().mockResolvedValue(activeExam),
    });
    submissionFindOneAndUpdate.mockResolvedValueOnce(null);
    submissionFindOne.mockResolvedValueOnce({
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
      answerRevision: 2,
    });

    await expect(invokeAutosave()).rejects.toMatchObject({ statusCode: 409 });
    expect(submissionFindOneAndUpdate).toHaveBeenCalledOnce();
    expect(submissionFindOne).toHaveBeenCalledWith({ examId, studentId });
  });
});
