import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  protect: vi.fn(),
  launchFindOne: vi.fn(),
  submissionFindOne: vi.fn(),
  userFindById: vi.fn(),
}));

vi.mock("../middleware/AuthMiddleware.js", () => ({
  protect: mocks.protect,
}));
vi.mock("../model/ExamLaunchToken.js", () => ({
  default: { findOne: mocks.launchFindOne },
}));
vi.mock("../model/Submission.js", () => ({
  default: { findOne: mocks.submissionFindOne },
}));
vi.mock("../repositories/user.js", () => ({
  userRepository: { findById: mocks.userFindById },
}));

const { protectStudentExam } = await import("../middleware/StudentExamSessionMiddleware.js");
const { hashSebCredential } = await import("../utils/sebSession.js");

const examId = "507f1f77bcf86cd799439011";
const studentId = "507f191e810c19729de860ea";
const launchId = "507f191e810c19729de860eb";
const submissionId = "507f191e810c19729de860ec";
const credential = "opaque-seb-session-credential";
const launchRecord = {
  _id: launchId,
  examId,
  studentId,
  submissionId,
  sebConfigKey: "a".repeat(64),
};
const submission = {
  _id: submissionId,
  examId,
  studentId,
  status: "in-progress",
  sessionEndsAt: new Date(Date.now() + 60_000),
  sebLaunchTokenId: launchId,
  sebConfigKey: launchRecord.sebConfigKey,
};
const student = { _id: studentId, role: "student", status: "active" };

function invoke(req) {
  const res = { clearCookie: vi.fn() };
  return new Promise((resolve, reject) => {
    protectStudentExam(req, res, (error) => {
      if (error) reject(error);
      else resolve({ req, res });
    });
  });
}

describe("scoped SEB exam session authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.launchFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(launchRecord),
    });
    mocks.submissionFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(submission),
    });
    mocks.userFindById.mockResolvedValue(student);
    mocks.protect.mockImplementation((_req, _res, next) => next());
  });

  it("authenticates the original student and exact active attempt from the HttpOnly credential", async () => {
    const request = {
      params: { examId },
      cookies: { sebExamSession: credential },
      headers: {},
    };
    const { req } = await invoke(request);

    expect(mocks.launchFindOne).toHaveBeenCalledWith(expect.objectContaining({
      sebSessionTokenHash: hashSebCredential(credential),
      purpose: "seb",
      expiresAt: { $gt: expect.any(Date) },
    }));
    expect(req.user).toBe(student);
    expect(req.sebExamLaunch).toBe(launchRecord);
    expect(req.sebExamSubmission).toBe(submission);
    expect(mocks.protect).not.toHaveBeenCalled();
  });

  it("rejects using a valid launch credential for a different exam URL", async () => {
    await expect(invoke({
      params: { examId: "507f191e810c19729de860ed" },
      cookies: { sebExamSession: credential },
      headers: {},
    })).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.submissionFindOne).not.toHaveBeenCalled();
  });

  it("rejects an inactive attempt and clears its browser credential", async () => {
    mocks.submissionFindOne.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue(null),
    });
    const req = {
      params: { examId },
      cookies: { sebExamSession: credential },
      headers: {},
    };

    await expect(invoke(req)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("leaves normal-browser exam authentication on the existing login path", async () => {
    const request = {
      params: { examId },
      cookies: { accessToken: "website-access-token" },
      headers: {},
    };
    await invoke(request);
    expect(mocks.protect).toHaveBeenCalledOnce();
    expect(mocks.launchFindOne).not.toHaveBeenCalled();
  });
});
