import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";

const mocks = vi.hoisted(() => ({
  examFindById: vi.fn(),
  userFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  submissionFindOneAndUpdate: vi.fn(),
  tokenCreate: vi.fn(),
  tokenFindOne: vi.fn(),
  tokenFindOneAndUpdate: vi.fn(),
  tokenUpdateOne: vi.fn(),
  auditCreate: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findById: mocks.examFindById } }));
vi.mock("../model/Submission.js", () => ({
  default: {
    findOne: mocks.submissionFindOne,
    findOneAndUpdate: mocks.submissionFindOneAndUpdate,
  },
}));
vi.mock("../model/User.js", () => ({ default: { findById: mocks.userFindById } }));
vi.mock("../model/ExamLaunchToken.js", () => ({
  default: {
    create: mocks.tokenCreate,
    findOne: mocks.tokenFindOne,
    findOneAndUpdate: mocks.tokenFindOneAndUpdate,
    updateOne: mocks.tokenUpdateOne,
    updateMany: vi.fn(),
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
  serveStudentSebConfig,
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

function invoke(handler, {
  user = student,
  params = { examId },
  body = {},
  request = {},
} = {}) {
  return new Promise((resolve, reject) => {
    const res = {
      set: vi.fn(),
      setHeader: vi.fn(),
      cookie: vi.fn(),
      clearCookie: vi.fn(),
      send: (responseBody) => resolve({ statusCode: 200, body: responseBody, res }),
      status: (statusCode) => ({
        json: (responseBody) => resolve({ statusCode, body: responseBody, res }),
      }),
    };
    handler({
      user,
      params,
      body,
      protocol: "http",
      originalUrl: "/api/v1/exams/student/seb-launch-token/redeem",
      get: (name) => name === "host" ? "localhost:8080" : undefined,
      headers: {},
      ...request,
    }, res, reject);
  });
}

describe("authenticated browser exam launch tokens", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    exam.security.sebRequired = false;
    exam.security.browserLock = false;
    mocks.examFindById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(exam),
    });
    mocks.userFindById.mockResolvedValue(student);
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(null),
    });
    mocks.submissionFindOneAndUpdate.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: "submission-1",
        status: "in-progress",
        sessionEndsAt: new Date(Date.now() + 60_000),
        sebLaunchTokenId: "seb-launch-record",
        sebConfigKey: "d".repeat(64),
      }),
    });
    mocks.tokenCreate.mockResolvedValue(undefined);
    mocks.tokenFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({ _id: "seb-launch-record", examId }),
    });
    mocks.assertExamCurrentlyEnterable.mockResolvedValue(undefined);
    mocks.assertStudentCanAccessExam.mockResolvedValue(undefined);
    mocks.auditCreate.mockResolvedValue(undefined);
  });

  it("issues a student-bound SEB deep link without downloading a configuration manually", async () => {
    exam.security.sebRequired = true;
    const response = await invoke(downloadStudentSebConfig, {
      body: { token: "midterm-2026" },
    });
    const stored = mocks.tokenCreate.mock.calls[0][0];
    const configToken = response.body.data.launchUrl.match(/seb-config\/([A-Za-z0-9_-]{43})$/)?.[1];

    expect(response.statusCode).toBe(201);
    expect(response.body.data).not.toHaveProperty("quitPassword");
    expect(response.body.data.launchUrl).toMatch(/^seb:\/\/localhost:5173\/api\/v1\/exams\/student\//);
    expect(configToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored).toMatchObject({
      purpose: "seb",
      audience: "unicores-web",
      action: "redeem-and-start",
      examId,
      studentId,
      submissionId: null,
      sebConfigKey: expect.stringMatching(/^[a-f\d]{64}$/),
      sebConfig: expect.stringContaining("<plist"),
      sebQuitUrl: expect.stringMatching(
        /^http:\/\/localhost:5173\/exam-session\/507f1f77bcf86cd799439011\?sebQuit=[A-Za-z0-9_-]{32}$/,
      ),
      launchExpiresAt: expect.any(Date),
      usedAt: null,
    });
    expect(stored).not.toHaveProperty("quitPassword");
    expect(stored.token).not.toBe(configToken);
    expect(stored.token).toBe(crypto.createHash("sha256").update(configToken).digest("hex"));
    expect(stored.sebStartUrl)
      .toBe(`http://localhost:5173/exam-session/${examId}?sebLaunchToken=${configToken}`);
    expect(stored.launchExpiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 120_000);
    expect(mocks.submissionFindOne).toHaveBeenCalledOnce();
    expect(mocks.submissionFindOneAndUpdate).not.toHaveBeenCalled();

    mocks.tokenFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue(stored),
    });
    const previousServingEnv = {
      frontendUrl: process.env.FRONTEND_URL,
      serverUrl: process.env.SERVER_URL,
      quitPassword: process.env.SEB_QUIT_PASSWORD,
    };
    process.env.FRONTEND_URL = "https://changed.example";
    process.env.SERVER_URL = "https://changed-api.example";
    process.env.SEB_QUIT_PASSWORD = "changed-quit-password";
    let config;
    try {
      config = await invoke(serveStudentSebConfig, {
        params: { examId, launchToken: configToken },
      });
    } finally {
      if (previousServingEnv.frontendUrl === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previousServingEnv.frontendUrl;
      if (previousServingEnv.serverUrl === undefined) delete process.env.SERVER_URL;
      else process.env.SERVER_URL = previousServingEnv.serverUrl;
      if (previousServingEnv.quitPassword === undefined) delete process.env.SEB_QUIT_PASSWORD;
      else process.env.SEB_QUIT_PASSWORD = previousServingEnv.quitPassword;
    }
    expect(config.body).toBe(stored.sebConfig);
    expect(config.body).toContain("<key>sendBrowserExamKey</key><true/>");
    expect(config.body).not.toContain("<key>sendConfigKey</key>");
    expect(config.body).toContain("<key>URLFilterEnable</key><true/>");
    expect(config.body).toContain("<key>URLFilterRules</key><array><dict>");
    expect(config.body).toContain(stored.sebStartUrl);
    expect(config.body).toContain(`<key>quitURL</key><string>${stored.sebQuitUrl}</string>`);
    expect(config.body).toContain("<key>allowQuit</key><true/>");
    const hashedQuitPassword = crypto
      .createHash("sha256")
      .update("123", "utf8")
      .digest("hex")
      .toUpperCase();
    expect(config.body).toContain(
      `<key>hashedQuitPassword</key><string>${hashedQuitPassword}</string>`,
    );
    expect(config.body).not.toContain("<key>quitPassword</key>");
    expect(config.body).not.toContain("<string>123</string>");
    exam.security.sebRequired = false;
  });

  it("uses the production frontend exam route as startURL and keeps the config endpoint separate", async () => {
    const previousEnv = {
      nodeEnv: process.env.NODE_ENV,
      websiteSiteName: process.env.WEBSITE_SITE_NAME,
      clientUrl: process.env.CLIENT_URL,
      frontendUrl: process.env.FRONTEND_URL,
      serverUrl: process.env.SERVER_URL,
      quitPassword: process.env.SEB_QUIT_PASSWORD,
    };
    delete process.env.NODE_ENV;
    process.env.WEBSITE_SITE_NAME = "unicore-api";
    process.env.CLIENT_URL = "https://www.unicores.tech";
    process.env.FRONTEND_URL = "https://www.unicores.tech";
    process.env.SERVER_URL = "https://apii.unicores.tech";
    process.env.SEB_QUIT_PASSWORD = "production-quit-password";
    exam.security.sebRequired = true;

    try {
      const response = await invoke(downloadStudentSebConfig, {
        body: { token: "MIDTERM-2026" },
      });
      const stored = mocks.tokenCreate.mock.calls[0][0];
      const launchToken = response.body.data.launchUrl.match(/seb-config\/([A-Za-z0-9_-]{43})$/)?.[1];

      expect(stored.sebStartUrl)
        .toMatch(new RegExp(`^https://www\\.unicores\\.tech/exam-session/${examId}\\?sebLaunchToken=`));
      expect(response.body.data.launchUrl)
        .toMatch(/^sebs:\/\/www\.unicores\.tech\/api\/v1\/exams\/student\//);
      expect(response.body.data.launchUrl).not.toContain("/exam-session/");
      expect(launchToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    } finally {
      exam.security.sebRequired = false;
      if (previousEnv.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnv.nodeEnv;
      if (previousEnv.websiteSiteName === undefined) delete process.env.WEBSITE_SITE_NAME;
      else process.env.WEBSITE_SITE_NAME = previousEnv.websiteSiteName;
      if (previousEnv.clientUrl === undefined) delete process.env.CLIENT_URL;
      else process.env.CLIENT_URL = previousEnv.clientUrl;
      if (previousEnv.frontendUrl === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previousEnv.frontendUrl;
      if (previousEnv.serverUrl === undefined) delete process.env.SERVER_URL;
      else process.env.SERVER_URL = previousEnv.serverUrl;
      if (previousEnv.quitPassword === undefined) delete process.env.SEB_QUIT_PASSWORD;
      else process.env.SEB_QUIT_PASSWORD = previousEnv.quitPassword;
    }
  });

  it("allows a fresh launch for an unconnected attempt without replacing its answers", async () => {
    exam.security.sebRequired = true;
    const previousKey = "e".repeat(64);
    const existingSubmission = {
      _id: "submission-1",
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
      sebLaunchTokenId: "previous-launch",
      sebConfigKey: previousKey,
      answers: [{ questionId: "question-1", answer: "saved" }],
    };
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(existingSubmission),
    });
    mocks.tokenFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: "previous-launch",
        examId,
        studentId,
        submissionId: existingSubmission._id,
        sebConfigKey: previousKey,
        connectedAt: null,
      }),
    });

    const result = await invoke(downloadStudentSebConfig, {
      body: { token: "MIDTERM-2026" },
    });

    expect(result.statusCode).toBe(201);
    expect(mocks.tokenCreate).toHaveBeenCalledOnce();
    expect(mocks.tokenCreate.mock.calls[0][0].submissionId)
      .toBe(existingSubmission._id);
    expect(mocks.submissionFindOneAndUpdate).not.toHaveBeenCalled();
    expect(existingSubmission.answers).toEqual([
      { questionId: "question-1", answer: "saved" },
    ]);
  });

  it("does not issue a replacement launch after the attempt connected to SEB", async () => {
    exam.security.sebRequired = true;
    const existingSubmission = {
      _id: "submission-1",
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
      sebLaunchTokenId: "previous-launch",
      sebConfigKey: "e".repeat(64),
    };
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(existingSubmission),
    });
    mocks.tokenFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: "previous-launch",
        examId,
        studentId,
        submissionId: existingSubmission._id,
        sebConfigKey: existingSubmission.sebConfigKey,
        connectedAt: new Date(),
      }),
    });

    await expect(invoke(downloadStudentSebConfig, {
      body: { token: "MIDTERM-2026" },
    })).rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.tokenCreate).not.toHaveBeenCalled();
  });

  it("atomically rebinds an unconnected attempt while preserving the original session", async () => {
    exam.security.sebRequired = true;
    const previousKey = "e".repeat(64);
    const newKey = "d".repeat(64);
    const deadline = new Date(Date.now() + 60_000);
    const existingSubmission = {
      _id: "submission-1",
      status: "in-progress",
      sessionEndsAt: deadline,
      sebLaunchTokenId: "previous-launch",
      sebConfigKey: previousKey,
      answers: [{ questionId: "question-1", answer: "saved" }],
    };
    const startUrl = `https://exams.example/exam-session/${examId}`;
    const requestUrl = "https://exams.example/api/v1/exams/student/seb-launch-token/redeem";
    const newLaunch = {
      _id: "new-launch",
      examId,
      studentId,
      submissionId: existingSubmission._id,
      sebConfigKey: newKey,
      sebStartUrl: startUrl,
    };
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(existingSubmission),
    });
    mocks.tokenFindOne
      .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(newLaunch) })
      .mockReturnValueOnce({
        select: vi.fn().mockResolvedValue({
          _id: "previous-launch",
          examId,
          studentId,
          submissionId: existingSubmission._id,
          sebConfigKey: previousKey,
          connectedAt: null,
        }),
      });
    mocks.tokenFindOneAndUpdate
      .mockReturnValueOnce({
        select: vi.fn().mockResolvedValue({ ...newLaunch, usedAt: new Date() }),
      })
      .mockResolvedValueOnce({ ...newLaunch, submissionId: existingSubmission._id });
    mocks.submissionFindOneAndUpdate.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue({
        ...existingSubmission,
        sebLaunchTokenId: newLaunch._id,
        sebConfigKey: newKey,
      }),
    });

    const result = await invoke(redeemSebLaunchToken, {
      body: { token: "f".repeat(43) },
      request: {
        protocol: "https",
        originalUrl: "/api/v1/exams/student/seb-launch-token/redeem",
        headers: {
          "x-safeexambrowser-configkeyhash": crypto
            .createHash("sha256")
            .update(`${requestUrl}${newKey}`)
            .digest("hex"),
        },
      },
    });

    expect(result.statusCode).toBe(200);
    expect(result.body.data).toMatchObject({
      examId,
      submissionId: existingSubmission._id,
      sessionEndsAt: deadline,
    });
    expect(mocks.submissionFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: existingSubmission._id,
        sebLaunchTokenId: "previous-launch",
        sebConfigKey: previousKey,
      }),
      { $set: { sebLaunchTokenId: newLaunch._id, sebConfigKey: newKey } },
      expect.objectContaining({ returnDocument: "after" }),
    );
    expect(mocks.tokenUpdateOne).toHaveBeenCalledWith(
      { _id: "previous-launch", submissionId: existingSubmission._id },
      { $set: { sebSessionTokenHash: null, expiresAt: expect.any(Date) } },
    );
    expect(existingSubmission.answers).toEqual([
      { questionId: "question-1", answer: "saved" },
    ]);
    expect(existingSubmission.sessionEndsAt).toBe(deadline);
  });

  it("rejects a competing recovery when another launch wins the attempt rebind", async () => {
    exam.security.sebRequired = true;
    const previousKey = "e".repeat(64);
    const newKey = "d".repeat(64);
    const existingSubmission = {
      _id: "submission-1",
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
      sebLaunchTokenId: "previous-launch",
      sebConfigKey: previousKey,
    };
    const startUrl = `https://exams.example/exam-session/${examId}`;
    const requestUrl = "https://exams.example/api/v1/exams/student/seb-launch-token/redeem";
    const newLaunch = {
      _id: "new-launch",
      examId,
      studentId,
      submissionId: existingSubmission._id,
      sebConfigKey: newKey,
      sebStartUrl: startUrl,
    };
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(existingSubmission),
    });
    mocks.tokenFindOne
      .mockReturnValueOnce({ select: vi.fn().mockResolvedValue(newLaunch) })
      .mockReturnValueOnce({
        select: vi.fn().mockResolvedValue({
          _id: "previous-launch",
          examId,
          studentId,
          submissionId: existingSubmission._id,
          sebConfigKey: previousKey,
          connectedAt: null,
        }),
      });
    mocks.tokenFindOneAndUpdate
      .mockReturnValueOnce({
        select: vi.fn().mockResolvedValue({ ...newLaunch, usedAt: new Date() }),
      })
      .mockResolvedValueOnce({ ...newLaunch, submissionId: existingSubmission._id });
    mocks.submissionFindOneAndUpdate.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue(null),
    });

    await expect(invoke(redeemSebLaunchToken, {
      body: { token: "g".repeat(43) },
      request: {
        protocol: "https",
        originalUrl: "/api/v1/exams/student/seb-launch-token/redeem",
        headers: {
          "x-safeexambrowser-configkeyhash": crypto
            .createHash("sha256")
            .update(`${requestUrl}${newKey}`)
            .digest("hex"),
        },
      },
    })).rejects.toMatchObject({ statusCode: 409 });

    expect(mocks.tokenUpdateOne).toHaveBeenCalledWith(
      { _id: newLaunch._id, submissionId: existingSubmission._id },
      {
        $set: {
          submissionId: null,
          sebSessionTokenHash: null,
          expiresAt: expect.any(Date),
        },
      },
    );
    expect(mocks.tokenUpdateOne).not.toHaveBeenCalledWith(
      { _id: "previous-launch", submissionId: existingSubmission._id },
      expect.any(Object),
    );
  });

  it("exchanges the one-time SEB token for a scoped attempt cookie", async () => {
    exam.security.sebRequired = true;
    const token = "c".repeat(43);
    const configKey = "d".repeat(64);
    const launchRecord = {
      _id: "seb-launch-record",
      examId,
      studentId,
      submissionId: null,
      sebConfigKey: configKey,
      sebStartUrl: `https://exams.example/exam-session/${examId}`,
      usedAt: new Date(),
    };
    const requestUrl = "https://exams.example/api/v1/exams/student/seb-launch-token/redeem";
    mocks.tokenFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue(launchRecord),
    });
    mocks.tokenFindOneAndUpdate
      .mockReturnValueOnce({
        select: vi.fn().mockResolvedValue(launchRecord),
      })
      .mockResolvedValueOnce({ ...launchRecord, submissionId: "submission-1" });
    const result = await invoke(redeemSebLaunchToken, {
      user: null,
      body: { token },
      request: {
        protocol: "https",
        originalUrl: "/api/v1/exams/student/seb-launch-token/redeem",
        get: (name) => name === "host" ? "exams.example" : undefined,
        headers: {
          "x-forwarded-proto": "https",
          "x-safeexambrowser-configkeyhash": crypto
            .createHash("sha256")
            .update(`${requestUrl}${configKey}`)
            .digest("hex"),
        },
      },
    });

    expect(result.statusCode).toBe(200);
    expect(result.body.data).toMatchObject({
      examId,
      submissionId: "submission-1",
    });
    expect(result.body.data).not.toHaveProperty("sessionToken");
    const cookieCredential = result.res.cookie.mock.calls[0][1];
    expect(result.res.cookie).toHaveBeenCalledWith(
      "sebExamSession",
      expect.any(String),
      expect.objectContaining({
        httpOnly: true,
        path: "/api",
        secure: true,
        sameSite: "none",
      }),
    );
    expect(cookieCredential).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.submissionFindOneAndUpdate).toHaveBeenCalledWith(
      { examId, studentId },
      {
        $setOnInsert: expect.objectContaining({
          examId,
          studentId,
          startedAt: expect.any(Date),
          sessionEndsAt: expect.any(Date),
          status: "in-progress",
          answers: [],
          sebConfigKey: configKey,
          sebLaunchTokenId: "seb-launch-record",
        }),
      },
      expect.objectContaining({
        upsert: true,
        returnDocument: "after",
        runValidators: true,
      }),
    );
    expect(mocks.tokenFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: "seb-launch-record",
        launchExpiresAt: { $gt: expect.any(Date) },
      }),
      { $set: { usedAt: expect.any(Date) } },
      expect.objectContaining({ returnDocument: "after" }),
    );
    const sessionUpdate = mocks.tokenFindOneAndUpdate.mock.calls[1][1].$set;
    expect(sessionUpdate.sebSessionTokenHash).toMatch(/^[a-f\d]{64}$/);
    expect(sessionUpdate.sebSessionTokenHash).not.toBe(cookieCredential);
    expect(result.body.data.sebSessionToken).toBeUndefined();
    expect(result.body.data.sessionEndsAt).toBeTruthy();
    exam.security.sebRequired = false;
  });

  it("rejects a handoff issued for a different attempt before consuming it", async () => {
    exam.security.sebRequired = true;
    const configKey = "d".repeat(64);
    const launchRecord = {
      _id: "seb-launch-record",
      examId,
      studentId,
      submissionId: "another-attempt",
      sebConfigKey: configKey,
      sebStartUrl: `https://exams.example/exam-session/${examId}`,
    };
    const existingSubmission = {
      _id: "submission-current",
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
      answers: [{ questionId: "question-1", answer: "saved" }],
    };
    const requestUrl = "https://exams.example/api/v1/exams/student/seb-launch-token/redeem";
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(existingSubmission),
    });
    mocks.tokenFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue(launchRecord),
    });

    await expect(invoke(redeemSebLaunchToken, {
      body: { token: "h".repeat(43) },
      request: {
        protocol: "https",
        originalUrl: "/api/v1/exams/student/seb-launch-token/redeem",
        get: (name) => name === "host" ? "exams.example" : undefined,
        headers: {
          "x-safeexambrowser-configkeyhash": crypto
            .createHash("sha256")
            .update(`${requestUrl}${configKey}`)
            .digest("hex"),
        },
      },
    })).rejects.toMatchObject({ statusCode: 409 });

    expect(mocks.tokenFindOneAndUpdate).not.toHaveBeenCalled();
    expect(existingSubmission.answers).toEqual([
      { questionId: "question-1", answer: "saved" },
    ]);
    exam.security.sebRequired = false;
  });

  it("rejects an expired or previously redeemed SEB handoff token", async () => {
    exam.security.sebRequired = true;
    mocks.tokenFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue(null),
    });

    await expect(invoke(redeemSebLaunchToken, {
      body: { token: "e".repeat(43) },
    })).rejects.toMatchObject({ statusCode: 410 });

    expect(mocks.tokenFindOne).toHaveBeenCalledWith(expect.objectContaining({
      purpose: "seb",
      audience: "unicores-web",
      action: "redeem-and-start",
      usedAt: null,
      launchExpiresAt: { $gt: expect.any(Date) },
    }));
    expect(mocks.submissionFindOneAndUpdate).not.toHaveBeenCalled();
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
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        status: "in-progress",
        sessionEndsAt: new Date(Date.now() + 60_000),
      }),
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
