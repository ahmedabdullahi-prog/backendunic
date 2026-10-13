import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  auditCreate,
  examFindById,
  launchCreate,
  launchFindOneAndUpdate,
  submissionFindOne,
  userFindById,
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
  createDesktopSession,
  setAuthCookies,
} = vi.hoisted(() => ({
  auditCreate: vi.fn(),
  examFindById: vi.fn(),
  launchCreate: vi.fn(),
  launchFindOneAndUpdate: vi.fn(),
  submissionFindOne: vi.fn(),
  userFindById: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
  createDesktopSession: vi.fn(),
  setAuthCookies: vi.fn(),
}));

vi.mock("../model/AuditLog.js", () => ({ default: { create: auditCreate } }));
vi.mock("../model/Exam.js", () => ({ default: { findById: examFindById } }));
vi.mock("../model/ExamLaunchToken.js", () => ({
  default: { create: launchCreate, findOneAndUpdate: launchFindOneAndUpdate },
}));
vi.mock("../model/Submission.js", () => ({ default: { findOne: submissionFindOne } }));
vi.mock("../model/User.js", () => ({ default: { findById: userFindById } }));
vi.mock("../services/auth.service.js", () => ({
  authService: { createDesktopSession },
}));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
}));
vi.mock("../utils/cookies.js", () => ({ setAuthCookies }));

const { createExamGuardLaunchTicket, redeemExamGuardLaunchTicket } =
  await import("../controller/ExamLaunchController.js");

const student = { _id: "student-1", role: "student", status: "active" };
const exam = {
  _id: "507f1f77bcf86cd799439011",
  title: "Midterm",
  instructions: "Read each question carefully.",
  timeLimit: 45,
  availableUntil: new Date("2030-01-01T00:00:00.000Z"),
  status: "active",
  security: { sebRequired: false },
  classId: { students: [], status: "active" },
};
const storedTicket = {
  _id: "ticket-record-1",
  examId: exam._id,
  studentId: student._id,
};
const issueQuery = {
  select: vi.fn().mockReturnThis(),
  populate: vi.fn().mockResolvedValue(exam),
};

function invoke(handler, { req = {}, responseBody = {} } = {}) {
  return new Promise((resolve, reject) => {
    let statusCode = 200;
    const headers = {};
    const res = {
      set: (name, value) => {
        headers[name] = value;
        return res;
      },
      status: (code) => {
        statusCode = code;
        return res;
      },
      json: (body) => {
        responseBody = body;
        resolve({ statusCode, headers, body: responseBody });
        return res;
      },
    };
    handler(req, res, reject);
  });
}

function issueRequest(overrides = {}) {
  return {
    params: { examId: exam._id },
    user: student,
    ...overrides,
  };
}

function redeemRequest(ticketValue, bodyOverrides = {}) {
  return {
    body: { ticket: ticketValue, ...bodyOverrides },
    headers: { "user-agent": "ExamGuard test" },
    ip: "127.0.0.1",
    socket: {},
  };
}

describe("ExamGuard launch tickets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    examFindById.mockReturnValue(issueQuery);
    submissionFindOne.mockResolvedValue(null);
    launchCreate.mockResolvedValue({});
    auditCreate.mockResolvedValue({});
    assertExamCurrentlyEnterable.mockResolvedValue(undefined);
    assertStudentCanAccessExam.mockResolvedValue(true);
    userFindById.mockResolvedValue(student);
    launchFindOneAndUpdate.mockResolvedValue(storedTicket);
    createDesktopSession.mockResolvedValue({
      accessToken: "server-access-jwt",
      refreshToken: "server-refresh-jwt",
      user: { id: student._id, name: "Student", email: "student@example.test" },
    });
  });

  it("issues a high-entropy ticket but stores only its hash", async () => {
    const result = await invoke(
      createExamGuardLaunchTicket,
      { req: issueRequest() },
    );

    expect(result.statusCode).toBe(201);
    expect(result.headers["Cache-Control"]).toBe("no-store");
    expect(result.body.data.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.body.data.exam.instructions).toBe("Read each question carefully.");
    expect(issueQuery.select).toHaveBeenCalledWith("-questions");
    const stored = launchCreate.mock.calls[0][0];
    expect(stored.token).toMatch(/^[a-f\d]{64}$/);
    expect(stored.token).not.toBe(result.body.data.ticket);
    expect(stored).toMatchObject({
      purpose: "examguard",
      audience: "examguard",
      action: "redeem-and-start",
      examId: exam._id,
      studentId: student._id,
      usedAt: null,
    });
    expect(stored.expiresAt.getTime() - Date.now()).toBeGreaterThan(55_000);
    expect(stored.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
  });

  it("issues tickets for otherwise eligible students absent from the class roster", async () => {
    const result = await invoke(createExamGuardLaunchTicket, { req: issueRequest() });
    expect(result.statusCode).toBe(201);
    expect(launchCreate).toHaveBeenCalledOnce();
  });

  it("rejects unavailable or unsupported-security exams before ticket issuance", async () => {
    issueQuery.populate.mockResolvedValueOnce({
      ...exam,
      security: { browserLock: true },
    });
    await expect(
      invoke(createExamGuardLaunchTicket, { req: issueRequest() }),
    ).rejects.toThrow(/managed browser lock/);
    expect(launchCreate).not.toHaveBeenCalled();

    assertStudentCanAccessExam.mockResolvedValue(undefined);
    assertExamCurrentlyEnterable.mockRejectedValueOnce(new Error("out of window"));
    await expect(
      invoke(createExamGuardLaunchTicket, { req: issueRequest() }),
    ).rejects.toThrow("out of window");
    expect(launchCreate).not.toHaveBeenCalled();

    issueQuery.populate.mockResolvedValueOnce({
      ...exam,
      security: { sebRequired: true },
    });
    await expect(
      invoke(createExamGuardLaunchTicket, { req: issueRequest() }),
    ).rejects.toThrow(/Safe Exam Browser/);
    expect(launchCreate).not.toHaveBeenCalled();

    issueQuery.populate.mockResolvedValueOnce({
      ...exam,
      security: { microphoneRequired: true },
    });
    const microphoneLaunch = await invoke(
      createExamGuardLaunchTicket,
      { req: issueRequest() },
    );
    expect(microphoneLaunch.statusCode).toBe(201);
    expect(microphoneLaunch.body.data.exam.security.microphoneRequired).toBe(true);
    expect(launchCreate).toHaveBeenCalledOnce();
  });

  it("atomically redeems one ticket and never returns JWT values", async () => {
    const ticketValue = "b".repeat(43);
    const result = await invoke(
      redeemExamGuardLaunchTicket,
      { req: redeemRequest(ticketValue) },
    );

    const filter = launchFindOneAndUpdate.mock.calls[0][0];
    expect(filter.token).toMatch(/^[a-f\d]{64}$/);
    expect(filter.token).not.toBe(ticketValue);
    expect(filter).toMatchObject({
      purpose: "examguard",
      audience: "examguard",
      action: "redeem-and-start",
      usedAt: null,
    });
    expect(filter.expiresAt.$gt).toBeInstanceOf(Date);
    expect(launchFindOneAndUpdate.mock.calls[0][1]).toEqual({
      $set: { usedAt: expect.any(Date) },
    });
    expect(launchFindOneAndUpdate.mock.calls[0][2]).toMatchObject({
      returnDocument: "after",
      runValidators: true,
    });
    expect(createDesktopSession).toHaveBeenCalledWith(
      student._id,
      { deviceId: null, userAgent: "ExamGuard test" },
      "127.0.0.1",
    );
    expect(setAuthCookies).toHaveBeenCalledWith(
      expect.any(Object),
      "server-access-jwt",
      "server-refresh-jwt",
      expect.any(Object),
    );
    expect(JSON.stringify(result.body)).not.toContain("server-access-jwt");
    expect(JSON.stringify(result.body)).not.toContain("server-refresh-jwt");
    expect(result.body.data.exam.id).toBe(exam._id);
    expect(result.body.data.exam.instructions).toBe("Read each question carefully.");
    expect(result.headers["Cache-Control"]).toBe("no-store");
    expect(userFindById).toHaveBeenCalledWith(storedTicket.studentId);
    expect(examFindById).toHaveBeenCalledWith(storedTicket.examId);
  });

  it("rejects malformed, expired, replayed, and caller-supplied identity or exam bindings", async () => {
    await expect(
      invoke(redeemExamGuardLaunchTicket, { req: redeemRequest("short") }),
    ).rejects.toThrow(/invalid or expired/i);
    expect(launchFindOneAndUpdate).not.toHaveBeenCalled();

    for (const binding of [
      { studentId: "attacker" },
      { examId: "507f191e810c19729de860ea" },
    ]) {
      await expect(
        invoke(redeemExamGuardLaunchTicket, {
          req: redeemRequest("c".repeat(43), binding),
        }),
      ).rejects.toThrow(/invalid or expired/i);
    }
    expect(launchFindOneAndUpdate).not.toHaveBeenCalled();

    launchFindOneAndUpdate.mockResolvedValueOnce(null);
    await expect(
      invoke(redeemExamGuardLaunchTicket, { req: redeemRequest("d".repeat(43)) }),
    ).rejects.toThrow(/invalid or expired/i);

    userFindById.mockResolvedValueOnce(null);
    await expect(
      invoke(redeemExamGuardLaunchTicket, { req: redeemRequest("e".repeat(43)) }),
    ).rejects.toThrow(/Student account/);
    expect(createDesktopSession).not.toHaveBeenCalled();
  });

  it("rechecks the exam window and rejects SEB exams again at redemption", async () => {
    assertExamCurrentlyEnterable.mockRejectedValueOnce(new Error("out of window"));
    await expect(
      invoke(redeemExamGuardLaunchTicket, { req: redeemRequest("h".repeat(43)) }),
    ).rejects.toThrow("out of window");
    expect(createDesktopSession).not.toHaveBeenCalled();

    examFindById.mockReturnValueOnce({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue({
        ...exam,
        security: { sebRequired: true },
      }),
    });
    await expect(
      invoke(redeemExamGuardLaunchTicket, { req: redeemRequest("i".repeat(43)) }),
    ).rejects.toThrow(/Safe Exam Browser/);
    expect(createDesktopSession).not.toHaveBeenCalled();
  });

  it("redeems a single-use ticket and creates a session for a student absent from the roster", async () => {
    const result = await invoke(redeemExamGuardLaunchTicket, {
      req: redeemRequest("f".repeat(43)),
    });
    expect(result.statusCode).toBe(200);
    expect(assertStudentCanAccessExam).toHaveBeenCalledWith(student, exam);
    expect(createDesktopSession).toHaveBeenCalledOnce();
  });

  it("rejects a race loser when two redemptions compete for a ticket", async () => {
    let claimed = false;
    launchFindOneAndUpdate.mockImplementation(async () => {
      if (claimed) return null;
      claimed = true;
      await Promise.resolve();
      return storedTicket;
    });

    const results = await Promise.allSettled([
      invoke(redeemExamGuardLaunchTicket, { req: redeemRequest("g".repeat(43)) }),
      invoke(redeemExamGuardLaunchTicket, { req: redeemRequest("g".repeat(43)) }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(createDesktopSession).toHaveBeenCalledOnce();
  });
});
