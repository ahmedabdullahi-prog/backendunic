import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
  acquireSession: vi.fn(),
  execCommand: vi.fn(),
  execCommandWithStatus: vi.fn(),
  stopSession: vi.fn(),
  validateTasks: vi.fn(),
  getActiveSessions: vi.fn(),
  getSessionMetadata: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({
  default: { findById: mocks.examFindById },
}));
vi.mock("../model/Submission.js", () => ({
  default: { findOne: mocks.submissionFindOne },
}));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable: mocks.assertExamCurrentlyEnterable,
  assertStudentCanAccessExam: mocks.assertStudentCanAccessExam,
}));
vi.mock("../services/DockerService.js", () => ({
  acquireSession: mocks.acquireSession,
  execCommand: mocks.execCommand,
  execCommandWithStatus: mocks.execCommandWithStatus,
  stopSession: mocks.stopSession,
  stopStudentSessions: vi.fn(),
  stopExamSessions: vi.fn(),
  validateTasks: mocks.validateTasks,
  getActiveSessions: mocks.getActiveSessions,
  getSessionMetadata: mocks.getSessionMetadata,
  listFiles: vi.fn(),
}));
vi.mock("../services/CodeRunnerService.js", () => ({
  runCode: vi.fn(),
  SUPPORTED_LANGUAGES: [],
}));
vi.mock("../services/ExecutionClientService.js", () => ({
  isRemoteExecutionConfigured: vi.fn(),
  runCodeRemotely: vi.fn(),
}));
vi.mock("../services/AzureSessionsService.js", () => ({
  isAzureSessionsConfigured: vi.fn(),
  runPythonInAzureSession: vi.fn(),
}));
vi.mock("../services/SqlLabService.js", () => ({ runQuery: vi.fn() }));

const {
  startTerminal,
  runTerminalCommand,
  validateLabTasks,
} = await import("../controller/LabController.js");

const examId = "507f1f77bcf86cd799439011";
const questionId = "507f1f77bcf86cd799439012";
const student = { _id: "507f191e810c19729de860ea", role: "student", status: "active" };
const validationCommands = [{ command: "test -f answer.txt", points: 2 }];
const question = { _id: questionId, type: "os_linux", validationCommands };
const exam = {
  _id: examId,
  questions: { id: vi.fn((id) => (id === questionId ? question : null)) },
};

function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn((body) => resolve({ statusCode: 200, body })),
    };
    handler(req, res, reject);
  });
}

function eligibleExam() {
  mocks.examFindById.mockReturnValue({
    populate: vi.fn().mockResolvedValue(exam),
  });
  mocks.submissionFindOne.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue({ sessionEndsAt: new Date(Date.now() + 60_000) }),
  });
}

describe("browser Linux lab authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eligibleExam();
    mocks.assertExamCurrentlyEnterable.mockResolvedValue(undefined);
    mocks.assertStudentCanAccessExam.mockResolvedValue(undefined);
    mocks.acquireSession.mockResolvedValue("terminal-1");
    mocks.getSessionMetadata.mockReturnValue({
      studentId: String(student._id),
      examId,
    });
    mocks.validateTasks.mockResolvedValue({ results: [], totalEarned: 0, totalPossible: 0 });
  });

  it("starts a terminal only for a question that supplies a Linux lab", async () => {
    const response = await invoke(startTerminal, {
      user: student,
      body: { examId, questionId },
    });
    expect(response.body.data.sessionId).toBe("terminal-1");
    expect(mocks.acquireSession).toHaveBeenCalledWith(student._id, examId);
  });

  it("requires a question id and rejects non-Linux exam questions", async () => {
    await expect(invoke(startTerminal, {
      user: student,
      body: { examId },
    })).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.acquireSession).not.toHaveBeenCalled();

    exam.questions.id.mockReturnValueOnce({ ...question, type: "essay" });
    await expect(invoke(startTerminal, {
      user: student,
      body: { examId, questionId },
    })).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.acquireSession).not.toHaveBeenCalled();
  });

  it("does not execute commands in another student's terminal session", async () => {
    mocks.getSessionMetadata.mockReturnValueOnce({
      studentId: "507f191e810c19729de860eb",
      examId,
    });
    await expect(invoke(runTerminalCommand, {
      user: student,
      body: { sessionId: "terminal-1", command: "cat answers.txt" },
    })).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.execCommand).not.toHaveBeenCalled();
    expect(mocks.execCommandWithStatus).not.toHaveBeenCalled();
  });

  it("returns real command streams, exit status, and the persistent working directory", async () => {
    mocks.execCommandWithStatus.mockResolvedValue({
      stdout: "answer\n",
      stderr: "warning\n",
      output: "answer\nwarning\n",
      exitCode: 2,
      cwd: "/home/student/projects",
    });
    const response = await invoke(runTerminalCommand, {
      user: student,
      body: { sessionId: "terminal-1", command: "python3 bad.py" },
    });
    expect(response.body.data).toMatchObject({
      stdout: "answer\n",
      stderr: "warning\n",
      exitCode: 2,
      cwd: "/home/student/projects",
    });
  });

  it("uses question-owned validation commands, not client-supplied commands", async () => {
    await invoke(validateLabTasks, {
      user: student,
      body: {
        sessionId: "terminal-1",
        questionId,
        validationCommands: [{ command: "cat /etc/passwd", points: 100 }],
      },
    });
    expect(mocks.validateTasks).toHaveBeenCalledWith("terminal-1", validationCommands);
  });
});
