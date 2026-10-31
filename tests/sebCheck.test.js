import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";

const mocks = vi.hoisted(() => ({
  launchFindOne: vi.fn(),
  submissionFindOne: vi.fn(),
}));

vi.mock("../model/ExamLaunchToken.js", () => ({
  default: { findOne: mocks.launchFindOne },
}));
vi.mock("../model/Submission.js", () => ({
  default: { findOne: mocks.submissionFindOne },
}));

const { assertSebConfigKey, assertSebIfRequired } =
  await import("../utils/sebCheck.js");
const { createSebSettings, getSebConfigKey } =
  await import("../utils/Sebconfig.js");

const examId = "507f1f77bcf86cd799439011";
const studentId = "507f191e810c19729de860ea";
const configKey = "b".repeat(64);
const launchRecordId = "507f191e810c19729de860eb";
const submissionId = "507f191e810c19729de860ec";
const requestPath = `/api/v1/exams/student/${examId}/start`;
const requestUrl = `https://exams.example${requestPath}`;

function hash(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function request(headers = {}, sebStartUrl = "https://exams.example/exam?sebLaunchToken=opaque") {
  return {
    protocol: "https",
    originalUrl: requestPath,
    get: (name) => name === "host" ? "exams.example" : headers[name.toLowerCase()],
    headers: {
      "x-safeexambrowser-configkeyhash": hash(`${requestUrl}${configKey}`),
      ...headers,
    },
    user: { _id: studentId, role: "student" },
    sebExamLaunch: {
      _id: launchRecordId,
      examId,
      studentId,
      submissionId,
      sebConfigKey: configKey,
      sebStartUrl,
    },
    sebExamSubmission: {
      _id: submissionId,
      sebLaunchTokenId: launchRecordId,
      sebConfigKey: configKey,
    },
  };
}

describe("SEB request verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: submissionId,
        sebLaunchTokenId: launchRecordId,
        sebConfigKey: configKey,
      }),
    });
  });

  it("accepts only a valid official Config Key hash bound to the student's attempt", async () => {
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      request(),
    )).resolves.toMatchObject({ _id: launchRecordId });

    expect(mocks.launchFindOne).not.toHaveBeenCalled();
    expect(mocks.submissionFindOne).toHaveBeenCalledWith({
      _id: submissionId,
      examId,
      studentId,
      status: "in-progress",
      sessionEndsAt: { $gt: expect.any(Date) },
    });
  });

  it("hashes the exact requested URL including its query and excluding fragments", async () => {
    const req = request();
    req.originalUrl = `${requestPath}?return=%2Fexam%2F#client-fragment`;
    req.headers["x-safeexambrowser-configkeyhash"] = hash(
      `https://exams.example${requestPath}?return=%2Fexam%2F${configKey}`,
    );

    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      req,
    )).resolves.toMatchObject({ _id: launchRecordId });
  });

  it("rejects a Config Key hash from a modified generated configuration", () => {
    const settings = createSebSettings(
      "https://exams.example/exam-session",
      Buffer.from("verification-salt"),
      ["https://www.unicores.tech"],
    );
    const expectedConfigKey = getSebConfigKey(settings);
    const modifiedConfigKey = getSebConfigKey({
      ...settings,
      allowSpellCheck: true,
    });
    const req = request({
      "x-safeexambrowser-configkeyhash": hash(
        `${requestUrl}${modifiedConfigKey}`,
      ),
    });
    req.sebExamLaunch.sebConfigKey = expectedConfigKey;

    expect(modifiedConfigKey).not.toBe(expectedConfigKey);
    expect(() => assertSebConfigKey(req.sebExamLaunch, req))
      .toThrow("Safe Exam Browser verification failed");
  });

  it("rejects a request whose attempt was rebound after middleware session lookup", async () => {
    mocks.submissionFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue({
        _id: submissionId,
        sebLaunchTokenId: "507f191e810c19729de860ed",
        sebConfigKey: "c".repeat(64),
      }),
    });
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      request(),
    )).rejects.toMatchObject({ statusCode: 403 });
  });

  it("does not accept a spoofed SEB user-agent without verified keys", async () => {
    const req = request({
      "user-agent": "SafeExamBrowser",
      "x-safeexambrowser-configkeyhash": undefined,
    });
    delete req.sebExamLaunch;
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      req,
    )).rejects.toMatchObject({ statusCode: 428 });
    expect(mocks.launchFindOne).not.toHaveBeenCalled();
  });

  it("rejects a valid key from a different attempt or a different URL", async () => {
    const wrongAttemptRequest = request();
    mocks.submissionFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue({
        _id: submissionId,
        sebLaunchTokenId: "507f191e810c19729de860ed",
        sebConfigKey: configKey,
      }),
    });
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      wrongAttemptRequest,
    )).rejects.toMatchObject({ statusCode: 403 });

    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      request({
        "x-safeexambrowser-configkeyhash": hash(`https://exams.example${requestPath}/other${configKey}`),
      }),
    )).rejects.toMatchObject({ statusCode: 403 });
  });

  it("verifies the public frontend URL when exam API traffic is proxied", async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(assertSebIfRequired(
        { _id: examId, security: { sebRequired: true } },
        request({
          "x-forwarded-host": "www.unicores.tech",
          "x-forwarded-proto": "https",
          "x-safeexambrowser-configkeyhash": hash(
            `https://www.unicores.tech${requestPath}${configKey}`,
          ),
        }, "https://www.unicores.tech/exam-session/507f1f77bcf86cd799439011"),
      )).resolves.toMatchObject({ _id: launchRecordId });
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it("uses the SEB launch origin instead of an internal reverse-proxy host", async () => {
    const sebOrigin = "https://www.unicores.tech";
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      request({
        "x-forwarded-host": "internal-api.service.local",
        "x-forwarded-proto": "http",
        "x-safeexambrowser-configkeyhash": hash(`${sebOrigin}${requestPath}${configKey}`),
      }, `${sebOrigin}/exam-session/${examId}`),
    )).resolves.toMatchObject({ _id: launchRecordId });
  });

  it("logs safe request fingerprints, backend build, and URL/header mismatch details", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const secretLaunchToken = "launch-token-must-not-be-logged";
    const req = request({
      host: "internal-api.service.local",
      "x-safeexambrowser-configkeyhash": "f".repeat(64),
    }, "https://www.unicores.tech/exam-session/507f1f77bcf86cd799439011");
    req.method = "POST";
    req.originalUrl = `${requestPath}?sebLaunchToken=${secretLaunchToken}`;
    req.sebExamLaunch.usedAt = new Date();
    req.sebExamLaunch.launchExpiresAt = new Date(Date.now() + 60_000);

    try {
      await expect(assertSebIfRequired(
        { _id: examId, security: { sebRequired: true } },
        req,
      )).rejects.toMatchObject({ statusCode: 403 });

      const log = JSON.stringify(warn.mock.calls[0][1]);
      const details = warn.mock.calls[0][1];
      expect(details).toMatchObject({
        buildId: "seb-config-key-seb-json-2026-10-31.1",
        stage: "config-key",
        reason: "INVALID_CONFIG_KEY",
        method: "POST",
        sebConfigKeyHeaderPresent: true,
        expectedConfigKeyCalculated: true,
        receivedHashMatchesExpected: false,
        tokenAlreadyConsumed: true,
        launchTokenStatus: "consumed",
        proxyHeaderStatus: "missing",
        diagnosticFlags: ["PROXY_HEADER_MISSING"],
      });
      expect(details.sebHeaderNamesReceived)
        .toContain("x-safeexambrowser-configkeyhash");
      expect(details.receivedHashFingerprint).toMatch(/^[a-f\d]{10}$/);
      expect(details.expectedHashFingerprint).toMatch(/^[a-f\d]{10}$/);
      expect(log).not.toContain(secretLaunchToken);
      expect(details.actualRequestUrl).not.toContain(secretLaunchToken);
    } finally {
      warn.mockRestore();
    }
  });

  it("rejects launch credentials issued to another student or another exam", async () => {
    mocks.launchFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue(null),
    });
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      { ...request(), user: { _id: "507f191e810c19729de860ed", role: "student" } },
    )).rejects.toMatchObject({ statusCode: 403 });

    await expect(assertSebIfRequired(
    { _id: "507f191e810c19729de860ed", security: { sebRequired: true } },
    request(),
    )).rejects.toMatchObject({ statusCode: 403 });
  });

  it("does not run SEB lookups for normal-browser exams", async () => {
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: false } },
      request(),
    )).resolves.toBeNull();
    expect(mocks.launchFindOne).not.toHaveBeenCalled();
    expect(mocks.submissionFindOne).not.toHaveBeenCalled();
  });
});
