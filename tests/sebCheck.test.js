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

const { assertSebIfRequired } = await import("../utils/sebCheck.js");

const examId = "507f1f77bcf86cd799439011";
const studentId = "507f191e810c19729de860ea";
const launchToken = "a".repeat(43);
const configKey = "b".repeat(64);
const launchRecordId = "507f191e810c19729de860eb";
const submissionId = "507f191e810c19729de860ec";
const requestPath = `/api/v1/exams/student/${examId}/start`;
const requestUrl = `https://exams.example${requestPath}`;

function hash(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function request(headers = {}) {
  return {
    protocol: "https",
    originalUrl: requestPath,
    get: (name) => name === "host" ? "exams.example" : headers[name.toLowerCase()],
    headers: {
      "x-unicore-seb-launch-token": launchToken,
      "x-safeexambrowser-configkeyhash": hash(`${requestUrl}${configKey}`),
      ...headers,
    },
    user: { _id: studentId, role: "student" },
  };
}

describe("SEB request verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.launchFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: launchRecordId,
        submissionId,
        sebConfigKey: configKey,
      }),
    });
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

    expect(mocks.launchFindOne).toHaveBeenCalledWith(expect.objectContaining({
      token: hash(launchToken),
      purpose: "seb",
      examId,
      studentId,
      usedAt: { $ne: null },
    }));
    expect(mocks.submissionFindOne).toHaveBeenCalledWith({ examId, studentId });
  });

  it("does not accept a spoofed SEB user-agent without verified keys", async () => {
    const req = request({
      "user-agent": "SafeExamBrowser",
      "x-safeexambrowser-configkeyhash": undefined,
      "x-unicore-seb-launch-token": undefined,
    });
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      req,
    )).rejects.toMatchObject({ statusCode: 428 });
    expect(mocks.launchFindOne).not.toHaveBeenCalled();
  });

  it("rejects a valid key from a different attempt or a different URL", async () => {
    mocks.submissionFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue({
        _id: submissionId,
        sebLaunchTokenId: "507f191e810c19729de860ed",
        sebConfigKey: configKey,
      }),
    });
    await expect(assertSebIfRequired(
      { _id: examId, security: { sebRequired: true } },
      request(),
    )).rejects.toMatchObject({ statusCode: 403 });

    mocks.submissionFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue({
        _id: submissionId,
        sebLaunchTokenId: launchRecordId,
        sebConfigKey: configKey,
      }),
    });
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
        }),
      )).resolves.toMatchObject({ _id: launchRecordId });
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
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
    expect(mocks.launchFindOne.mock.calls[0][0].studentId)
      .toBe("507f191e810c19729de860ed");

    mocks.launchFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue(null),
    });
    await expect(assertSebIfRequired(
      { _id: "507f191e810c19729de860ed", security: { sebRequired: true } },
      request(),
    )).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.launchFindOne.mock.calls[1][0].examId)
      .toBe("507f191e810c19729de860ed");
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
