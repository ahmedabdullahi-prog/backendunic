import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  examFindById,
  submissionFindOne,
  assertExamCurrentlyEnterable,
  assertStudentEnrolledInExam,
  submissionSave,
} = vi.hoisted(() => ({
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentEnrolledInExam: vi.fn(),
  submissionSave: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findById: examFindById } }));
vi.mock("../model/Submission.js", () => ({ default: { findOne: submissionFindOne } }));
vi.mock("../services/grading.service.js", () => ({ autoGradeSubmission: vi.fn() }));
vi.mock("../services/Examlifecycle.service.js", () => ({
  syncExamStatuses: vi.fn(),
  syncSingleExamStatus: vi.fn(),
  recheckGradingCompletion: vi.fn(),
}));
vi.mock("../model/class.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../model/ExamLaunchToken.js", () => ({ default: { findOne: vi.fn(), create: vi.fn() } }));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable,
  assertStudentEnrolledInExam,
}));
vi.mock("../services/examDeadline.service.js", () => ({ finalizeExpiredSubmission: vi.fn() }));
vi.mock("../services/examSessionStatus.service.js", () => ({ getStudentExamSessionStatus: vi.fn() }));
vi.mock("../utils/Sebconfig.js", () => ({ buildSebPlist: vi.fn() }));

const { proctorHeartbeat } = await import("../controller/ExamController.js");

const examId = "507f1f77bcf86cd799439011";
const studentId = "student-1";
const exam = {
  _id: examId,
  security: { cameraRequired: true, sebRequired: false },
};
const submission = {
  sessionEndsAt: new Date(Date.now() + 60_000),
  cheatingLogs: [],
  save: submissionSave,
};

function invoke(req) {
  return new Promise((resolve, reject) => {
    const res = {
      status: (statusCode) => ({
        json: (body) => resolve({ statusCode, body }),
      }),
    };
    proctorHeartbeat(req, res, reject);
  });
}

function request(overrides = {}) {
  return {
    params: { examId },
    user: { _id: studentId, role: "student", status: "active" },
    headers: { "user-agent": "ExamGuard" },
    body: { cameraOk: true },
    ...overrides,
  };
}

describe("existing exam proctor heartbeat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    examFindById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(exam),
    });
    submissionFindOne.mockResolvedValue(submission);
    submissionSave.mockResolvedValue(submission);
    assertExamCurrentlyEnterable.mockResolvedValue(undefined);
    assertStudentEnrolledInExam.mockResolvedValue(undefined);
    submission.proctoring = {};
    submission.cheatingLogs = [];
    submission.sessionEndsAt = new Date(Date.now() + 60_000);
  });

  it("stores camera state and a bounded JPEG snapshot on the active attempt", async () => {
    const snapshot = "data:image/jpeg;base64,aGVsbG8=";
    const result = await invoke(request({ body: { cameraOk: true, snapshot } }));
    expect(result.statusCode).toBe(200);
    expect(result.body.data.recorded).toBe(true);
    expect(submission.proctoring.cameraOk).toBe(true);
    expect(submission.proctoring.lastSnapshot).toBe(snapshot);
    expect(submissionSave).toHaveBeenCalledOnce();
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

  it("revalidates enrollment and the server-side attempt deadline", async () => {
    assertStudentEnrolledInExam.mockRejectedValueOnce(new Error("not enrolled"));
    await expect(invoke(request())).rejects.toThrow("not enrolled");
    expect(submissionFindOne).not.toHaveBeenCalled();

    submission.sessionEndsAt = new Date(Date.now() - 1);
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 410 });
    expect(submissionSave).not.toHaveBeenCalled();
  });
});
