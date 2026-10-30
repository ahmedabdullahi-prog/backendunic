import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";

const mocks = vi.hoisted(() => ({
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  tokenCreate: vi.fn(),
  tokenFindOne: vi.fn(),
  tokenFindOneAndUpdate: vi.fn(),
  auditCreate: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findById: mocks.examFindById } }));
vi.mock("../model/Submission.js", () => ({
  default: { findOne: mocks.submissionFindOne },
}));
vi.mock("../model/ExamLaunchToken.js", () => ({
  default: {
    create: mocks.tokenCreate,
    findOne: mocks.tokenFindOne,
    findOneAndUpdate: mocks.tokenFindOneAndUpdate,
  },
}));
vi.mock("../model/AuditLog.js", () => ({ default: { create: mocks.auditCreate } }));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable: mocks.assertExamCurrentlyEnterable,
  assertStudentCanAccessExam: mocks.assertStudentCanAccessExam,
}));

const {
  createBrowserExamLaunchToken,
  downloadStudentSebConfig,
  redeemSebLaunchToken,
  redeemBrowserExamLaunchToken,
} = await import("../controller/ExamLaunchController.js");

const examId = "507f1f77bcf86cd799439011";
const studentId = "507f191e810c19729de860ea";
const exam = {
  _id: examId,
  title: "Midterm",
  instructions: "Read the questions.",
  availableFrom: new Date(Date.now() - 60_000),
  availableUntil: new Date(Date.now() + 3_600_000),
  timeLimit: 45,
  token: "MIDTERM-2026",
  status: "active",
  classId: { status: "active" },
  security: { sebRequired: false, browserLock: false },
};
const student = { _id: studentId, role: "student", status: "active" };

function invoke(handler, { user = student, params = { examId }, body = {} } = {}) {
  return new Promise((resolve, reject) => {
    const res = {
      set: vi.fn(),
      status: (statusCode) => ({
        json: (responseBody) => resolve({ statusCode, body: responseBody }),
      }),
    };
    handler({ user, params, body }, res, reject);
  });
}

describe("authenticated browser exam launch tokens", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    exam.security.sebRequired = false;
    exam.security.browserLock = false;
    mocks.examFindById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(exam),
    });
    mocks.submissionFindOne.mockResolvedValue(null);
    mocks.tokenCreate.mockResolvedValue(undefined);
    mocks.tokenFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({ _id: "seb-launch-record", examId }),
    });
    mocks.assertExamCurrentlyEnterable.mockResolvedValue(undefined);
    mocks.assertStudentCanAccessExam.mockResolvedValue(undefined);
    mocks.auditCreate.mockResolvedValue(undefined);
  });

  it("creates a student-specific SEB configuration and stores only its launch token hash", async () => {
    exam.security.sebRequired = true;
    const response = await new Promise((resolve, reject) => {
      const res = {
        set: vi.fn(),
        setHeader: vi.fn(),
        send: (body) => resolve({ body, headers: res.setHeader.mock.calls }),
      };
      downloadStudentSebConfig(
        {
          user: student,
          params: { examId },
          body: { token: "midterm-2026" },
          protocol: "http",
          get: () => "localhost:8080",
        },
        res,
        reject,
      );
    });
    const stored = mocks.tokenCreate.mock.calls[0][0];
    const configToken = response.body.match(/sebLaunchToken=([A-Za-z0-9_-]{43})/)?.[1];

    expect(configToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored).toMatchObject({
      purpose: "seb",
      audience: "unicores-web",
      action: "redeem-and-start",
      examId,
      studentId,
      sebConfigKey: expect.stringMatching(/^[a-f\d]{64}$/),
      usedAt: null,
    });
    expect(stored.token).not.toBe(configToken);
    expect(stored.token).toBe(crypto.createHash("sha256").update(configToken).digest("hex"));
    expect(response.body).toContain("<key>sendBrowserExamKey</key><true/>");
    expect(response.body).toContain("<key>browserWindowWebView</key><integer>2</integer>");
    expect(response.body).toContain(`<key>startURL</key><string>http://localhost:5173/exam-session/${examId}?sebLaunchToken=${configToken}</string>`);
    exam.security.sebRequired = false;
  });

  it("redeems an SEB launch token once for the authenticated student", async () => {
    exam.security.sebRequired = true;
    mocks.tokenFindOneAndUpdate.mockResolvedValue({
      _id: "seb-launch-record",
      examId,
      studentId,
    });
    const result = await invoke(redeemSebLaunchToken, {
      body: { token: "c".repeat(43) },
    });

    expect(result.statusCode).toBe(200);
    expect(result.body.data.examId).toBe(examId);
    expect(mocks.tokenFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: "seb-launch-record",
        studentId,
        usedAt: null,
        expiresAt: { $gt: expect.any(Date) },
      }),
      { $set: { usedAt: expect.any(Date) } },
      expect.objectContaining({ returnDocument: "after" }),
    );
    exam.security.sebRequired = false;
  });

  it("issues a short-lived unpredictable token bound to the student and exam", async () => {
    const result = await invoke(createBrowserExamLaunchToken, {
      body: { token: "midterm-2026" },
    });
    const stored = mocks.tokenCreate.mock.calls[0][0];

    expect(result.statusCode).toBe(201);
    expect(result.body.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored).toMatchObject({
      purpose: "browser",
      audience: "unicores-web",
      action: "redeem-and-start",
      examId,
      studentId,
      usedAt: null,
    });
    expect(stored.token).not.toBe(result.body.data.token);
    expect(stored.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(mocks.assertExamCurrentlyEnterable).toHaveBeenCalledOnce();
    expect(mocks.assertStudentCanAccessExam).toHaveBeenCalledWith(student, exam);
  });

  it("rejects inactive student accounts before issuing a token", async () => {
    await expect(invoke(createBrowserExamLaunchToken, {
      user: { ...student, status: "suspended" },
      body: { token: "MIDTERM-2026" },
    })).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.tokenCreate).not.toHaveBeenCalled();
  });

  it("rejects exams unavailable under explicit managed-browser or SEB policy", async () => {
    exam.security.browserLock = true;
    await expect(invoke(createBrowserExamLaunchToken, {
      body: { token: "MIDTERM-2026" },
    })).rejects.toMatchObject({
      statusCode: 428,
    });
    expect(mocks.tokenCreate).not.toHaveBeenCalled();

    exam.security.browserLock = false;
    exam.security.sebRequired = true;
    await expect(invoke(createBrowserExamLaunchToken, {
      body: { token: "MIDTERM-2026" },
    })).rejects.toMatchObject({
      statusCode: 428,
    });
    expect(mocks.tokenCreate).not.toHaveBeenCalled();
    exam.security.sebRequired = false;
  });

  it("requires the exam's human access token before issuing a browser launch token", async () => {
    await expect(invoke(createBrowserExamLaunchToken, {
      body: { token: "WRONG-EXAM" },
    })).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.tokenCreate).not.toHaveBeenCalled();
  });

  it("redeems once and binds redemption to the authenticated student", async () => {
    const token = "a".repeat(43);
    const record = { _id: "token-record", examId, studentId };
    mocks.tokenFindOneAndUpdate.mockResolvedValue(record);
    const result = await invoke(redeemBrowserExamLaunchToken, { body: { token } });
    const [filter, update, options] = mocks.tokenFindOneAndUpdate.mock.calls[0];

    expect(result.statusCode).toBe(200);
    expect(result.body.data).toMatchObject({ examId, attemptStatus: null });
    expect(filter).toMatchObject({
      token: expect.any(String),
      purpose: "browser",
      audience: "unicores-web",
      action: "redeem-and-start",
      studentId,
      usedAt: null,
      expiresAt: { $gt: expect.any(Date) },
    });
    expect(update).toMatchObject({ $set: { usedAt: expect.any(Date) } });
    expect(options.returnDocument).toBe("after");
    expect(filter.token).not.toBe(token);
  });

  it("rejects expired, replayed, malformed, and another student's token", async () => {
    const token = "b".repeat(43);
    mocks.tokenFindOneAndUpdate.mockResolvedValue(null);
    await expect(invoke(redeemBrowserExamLaunchToken, { body: { token } }))
      .rejects.toMatchObject({ statusCode: 410 });
    await expect(invoke(redeemBrowserExamLaunchToken, { body: { token: "invalid" } }))
      .rejects.toMatchObject({ statusCode: 410 });
    await expect(invoke(redeemBrowserExamLaunchToken, {
      user: { ...student, _id: "507f191e810c19729de860eb" },
      body: { token },
    })).rejects.toMatchObject({ statusCode: 410 });
    expect(mocks.tokenFindOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(mocks.tokenFindOneAndUpdate.mock.calls[1][0].studentId)
      .toBe("507f191e810c19729de860eb");
  });

  it("returns the same active attempt during re-entry instead of creating one", async () => {
    mocks.submissionFindOne.mockResolvedValue({
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
    });
    mocks.tokenFindOneAndUpdate.mockResolvedValue({ _id: "token-record", examId });

    const result = await invoke(redeemBrowserExamLaunchToken, {
      body: { token: "c".repeat(43) },
    });

    expect(result.body.data.attemptStatus).toBe("in-progress");
    expect(mocks.submissionFindOne).toHaveBeenCalledWith({ examId, studentId });
    expect(mocks.tokenCreate).not.toHaveBeenCalled();
  });
});
