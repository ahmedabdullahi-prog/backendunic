import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  examFindOne,
  examFindById,
  submissionFindOne,
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
  submissionSave,
} = vi.hoisted(() => ({
  examFindOne: vi.fn(),
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
  submissionSave: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({
  default: { findById: examFindById, findOne: examFindOne },
}));
vi.mock("../model/Submission.js", () => ({ default: { findOne: submissionFindOne } }));
vi.mock("../services/grading.service.js", () => ({ autoGradeSubmission: vi.fn() }));
vi.mock("../services/Examlifecycle.service.js", () => ({
  syncExamStatuses: vi.fn(),
  syncSingleExamStatus: vi.fn(),
  recheckGradingCompletion: vi.fn(),
}));
vi.mock("../model/class.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../model/ExamLaunchToken.js", () => ({
  default: { findOne: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
}));
vi.mock("../services/examDeadline.service.js", () => ({ finalizeExpiredSubmission: vi.fn() }));
vi.mock("../services/examSessionStatus.service.js", () => ({ getStudentExamSessionStatus: vi.fn() }));
vi.mock("../utils/Sebconfig.js", () => ({ buildSebPlist: vi.fn() }));

const { proctorHeartbeat, validateExamToken } =
  await import("../controller/ExamController.js");

const examId = "507f1f77bcf86cd799439011";
const studentId = "student-1";
const exam = {
  _id: examId,
  status: "active",
  availableFrom: new Date(Date.now() - 60_000),
  availableUntil: new Date(Date.now() + 3_600_000),
  questions: [],
  classId: { status: "active", students: [] },
  security: { cameraRequired: true, sebRequired: false },
};
const submission = {
  sessionEndsAt: new Date(Date.now() + 60_000),
  cheatingLogs: [],
  save: submissionSave,
};

function invoke(req, handler = proctorHeartbeat) {
  return new Promise((resolve, reject) => {
    const res = {
      set: vi.fn(),
      status: (statusCode) => ({
        json: (body) => resolve({ statusCode, body }),
      }),
    };
    handler(req, res, reject);
  });
}

function request(overrides = {}) {
  return {
    params: { examId },
    user: { _id: studentId, role: "student", status: "active" },
    headers: { "user-agent": "Chrome" },
    body: { cameraOk: true },
    ...overrides,
  };
}

describe("existing exam proctor heartbeat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    examFindOne.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(exam),
    });
    examFindById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(exam),
    });
    submissionFindOne.mockResolvedValue(submission);
    submissionSave.mockResolvedValue(submission);
    assertExamCurrentlyEnterable.mockResolvedValue(undefined);
    assertStudentCanAccessExam.mockResolvedValue(undefined);
    submission.proctoring = {};
    submission.cheatingLogs = [];
    submission.sessionEndsAt = new Date(Date.now() + 60_000);
  });

  it("validates a token for an active student absent from the class roster", async () => {
    const result = await invoke(request({
      body: { token: "midterm-token" },
    }), validateExamToken);

    expect(result.statusCode).toBe(200);
    expect(result.body.data.examId).toBe(examId);
    expect(examFindOne).toHaveBeenCalledWith({ token: "MIDTERM-TOKEN" });
    expect(assertStudentCanAccessExam).toHaveBeenCalledWith(request().user, exam);
  });

  it("continues to reject an invalid exam token", async () => {
    examFindOne.mockReturnValueOnce({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(null),
    });

    await expect(invoke(request({
      body: { token: "invalid" },
    }), validateExamToken)).rejects.toMatchObject({ statusCode: 404 });
    expect(assertStudentCanAccessExam).not.toHaveBeenCalled();
  });

  it("stores camera presence only and rejects media payloads", async () => {
    const snapshot = "data:image/jpeg;base64,aGVsbG8=";
    const result = await invoke(request());
    expect(result.statusCode).toBe(200);
    expect(result.body.data.recorded).toBe(true);
    expect(submission.proctoring.cameraOk).toBe(true);
    expect(submission.proctoring.lastSnapshot).toBeUndefined();
    expect(submissionSave).toHaveBeenCalledOnce();
    await expect(invoke(request({ body: { cameraOk: true, snapshot } }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("stores microphone status without accepting or persisting audio data", async () => {
    const microphoneExam = {
      ...exam,
      security: { cameraRequired: false, microphoneRequired: true, sebRequired: false },
    };
    examFindById.mockReturnValueOnce({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(microphoneExam),
    });

    const result = await invoke(request({
      body: { microphoneOk: true },
    }));
    expect(result.statusCode).toBe(200);
    expect(submission.proctoring.microphoneOk).toBe(true);
    expect(submission.proctoring.lastSnapshot).toBeUndefined();
    expect(submissionSave).toHaveBeenCalledOnce();

    await expect(invoke(request({
      body: { microphoneOk: true, audio: "data:audio/webm;base64,..." },
    }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects invalid media payloads and exams without camera monitoring", async () => {
    await expect(invoke(request({
      body: { cameraOk: true, snapshot: "data:image/svg+xml;base64,PHN2Zz4=" },
    }))).rejects.toMatchObject({ statusCode: 400 });
    expect(examFindById).not.toHaveBeenCalled();

    examFindById.mockReturnValueOnce({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue({
        ...exam,
        security: { cameraRequired: false, sebRequired: false },
      }),
    });
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 403 });
    expect(submissionSave).not.toHaveBeenCalled();
  });

  it("keeps the server-side attempt deadline enforced without a roster requirement", async () => {
    await invoke(request());
    expect(assertStudentCanAccessExam).toHaveBeenCalledWith(request().user, exam);
    submission.sessionEndsAt = new Date(Date.now() - 1);
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 410 });
    expect(submissionSave).toHaveBeenCalledOnce();
  });
});
