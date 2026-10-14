import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  examFindById,
  submissionFindOne,
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
  runCode,
  runQuery,
  isAzureSessionsConfigured,
  runPythonInAzureSession,
  isRemoteExecutionConfigured,
  runCodeRemotely,
} = vi.hoisted(() => ({
  examFindById: vi.fn(),
  submissionFindOne: vi.fn(),
  assertExamCurrentlyEnterable: vi.fn(),
  assertStudentCanAccessExam: vi.fn(),
  runCode: vi.fn(),
  runQuery: vi.fn(),
  isAzureSessionsConfigured: vi.fn(),
  runPythonInAzureSession: vi.fn(),
  isRemoteExecutionConfigured: vi.fn(),
  runCodeRemotely: vi.fn(),
}));

vi.mock("../model/Exam.js", () => ({ default: { findById: examFindById } }));
vi.mock("../model/Submission.js", () => ({ default: { findOne: submissionFindOne } }));
vi.mock("../services/examEligibility.service.js", () => ({
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
}));
vi.mock("../services/AzureSessionsService.js", () => ({
  isAzureSessionsConfigured,
  runPythonInAzureSession,
}));
vi.mock("../services/ExecutionClientService.js", () => ({
  isRemoteExecutionConfigured,
  runCodeRemotely,
}));
vi.mock("../services/CodeRunnerService.js", () => ({
  runCode,
  SUPPORTED_LANGUAGES: ["python", "javascript", "c", "cpp", "csharp"],
}));
vi.mock("../services/SqlLabService.js", () => ({ runQuery }));

const { runStudentExamCode } = await import("../controller/ExamCodeController.js");

const questionId = "507f1f77bcf86cd799439012";
const exam = {
  _id: "507f1f77bcf86cd799439011",
  security: { sebRequired: false },
  questions: {
    id: vi.fn(() => ({ type: "lab", allowedLanguages: ["python"] })),
  },
};

function invoke(req) {
  return new Promise((resolve, reject) => {
    const res = {
      status: (statusCode) => ({
        json: (body) => resolve({ statusCode, body }),
      }),
    };
    runStudentExamCode(req, res, reject);
  });
}

function request(overrides = {}) {
  return {
    params: { examId: exam._id, questionId },
    body: { language: "python", code: "print(42)", stdin: "" },
    user: { _id: "student-1", role: "student", status: "active" },
    headers: { "user-agent": "Chrome" },
    ...overrides,
  };
}

describe("browser code execution authorization", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ENABLE_DOCKER_SANDBOX", "");
    exam.security.sebRequired = false;
    examFindById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue(exam),
    });
    submissionFindOne.mockResolvedValue({
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() + 60_000),
    });
    assertExamCurrentlyEnterable.mockResolvedValue(undefined);
    assertStudentCanAccessExam.mockResolvedValue(undefined);
    isAzureSessionsConfigured.mockReturnValue(false);
    isRemoteExecutionConfigured.mockReturnValue(false);
    runCode.mockResolvedValue({
      ok: true,
      stdout: "42",
      stderr: "",
      output: "42",
      exitCode: 0,
      executionTime: 8,
      timedOut: false,
    });
  });

  it("authorizes the active enrolled attempt and returns bounded output", async () => {
    const result = await invoke(request());
    expect(result.statusCode).toBe(200);
    expect(result.body.data.output).toBe("42");
    expect(result.body.data.stdout).toBe("42");
    expect(result.body.data.stderr).toBe("");
    expect(runCode).toHaveBeenCalledWith("python", "print(42)", "");
    expect(submissionFindOne).toHaveBeenCalledWith({
      examId: exam._id,
      studentId: "student-1",
    });
  });

  it("uses local Docker when explicitly enabled, even if Azure and the remote bridge are configured", async () => {
    vi.stubEnv("ENABLE_DOCKER_SANDBOX", "true");
    isAzureSessionsConfigured.mockReturnValue(true);
    isRemoteExecutionConfigured.mockReturnValue(true);

    const result = await invoke(request({
      body: {
        language: "python",
        code: 'print("UNICORE_PYTHON_RUNNER_OK")\nprint(2 + 3)',
        stdin: "",
      },
    }));

    expect(result.statusCode).toBe(200);
    expect(runCode).toHaveBeenCalledWith(
      "python",
      'print("UNICORE_PYTHON_RUNNER_OK")\nprint(2 + 3)',
      "",
    );
    expect(runPythonInAzureSession).not.toHaveBeenCalled();
    expect(runCodeRemotely).not.toHaveBeenCalled();
  });

  it("preserves separate stdout, stderr, exit status, and timeout metadata", async () => {
    runCode.mockResolvedValueOnce({
      ok: false,
      stdout: "before error\n",
      stderr: "Traceback: failure\n",
      output: "before error\n",
      exitCode: 1,
      executionTime: 12,
      timedOut: true,
    });
    const result = await invoke(request());
    expect(result.body.data).toMatchObject({
      ok: false,
      stdout: "before error\n",
      stderr: "Traceback: failure\n",
      output: "before error\n",
      exitCode: 1,
      executionTime: 12,
      timedOut: true,
      executionStatus: "timed_out",
    });
  });

  it("normalizes Azure output into separate streams on the exam response", async () => {
    isAzureSessionsConfigured.mockReturnValue(true);
    runPythonInAzureSession.mockResolvedValueOnce({
      ok: false,
      stdout: "before error\n",
      stderr: "ValueError: UNICORE_TEST_ERROR\n",
      output: "before error\nValueError: UNICORE_TEST_ERROR\n",
      exitCode: 1,
      executionTime: 17,
      serviceLatency: 24,
      timedOut: false,
      executionStatus: "failed",
    });

    const result = await invoke(request());

    expect(runPythonInAzureSession).toHaveBeenCalledWith(
      "student-1-507f1f77bcf86cd799439011-507f1f77bcf86cd799439012",
      "print(42)",
    );
    expect(result.statusCode).toBe(200);
    expect(result.body.data).toMatchObject({
      ok: false,
      stdout: "before error\n",
      stderr: "ValueError: UNICORE_TEST_ERROR\n",
      exitCode: 1,
      executionTime: 17,
      timedOut: false,
      executionStatus: "failed",
    });
  });

  it("runs SQL through the isolated per-student exam question database", async () => {
    const sqlQuestion = {
      type: "lab",
      allowedLanguages: ["sql"],
      sqlSchema: "CREATE TABLE data (id INTEGER);",
    };
    exam.questions.id.mockReturnValueOnce(sqlQuestion);
    runQuery.mockReturnValueOnce({
      ok: true,
      type: "table",
      columns: ["id"],
      rows: [[1]],
      message: "1 row(s) returned",
    });
    const result = await invoke(request({
      body: { language: "sql", code: "SELECT * FROM data;" },
    }));
    expect(runQuery).toHaveBeenCalledWith(
      "student-1",
      `${exam._id}:${questionId}`,
      sqlQuestion.sqlSchema,
      "SELECT * FROM data;",
    );
    expect(result.body.data).toMatchObject({ ok: true, columns: ["id"], rows: [[1]] });
  });

  it("rejects a language not enabled on the coding question", async () => {
    await expect(invoke(request({
      body: { language: "javascript", code: "console.log(42)" },
    }))).rejects.toMatchObject({ statusCode: 403 });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("rejects attempts that are not active or have expired", async () => {
    submissionFindOne.mockResolvedValueOnce(null);
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 403 });
    submissionFindOne.mockResolvedValueOnce({
      status: "in-progress",
      sessionEndsAt: new Date(Date.now() - 1),
    });
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 410 });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("rejects code execution for non-coding questions", async () => {
    exam.questions.id.mockReturnValueOnce({ type: "essay", allowedLanguages: [] });
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 403 });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("keeps Safe Exam Browser-required exams blocked in a standard browser", async () => {
    exam.security.sebRequired = true;
    await expect(invoke(request())).rejects.toMatchObject({ statusCode: 428 });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("rechecks exam availability for every run without a roster requirement", async () => {
    assertExamCurrentlyEnterable.mockRejectedValueOnce(new Error("unavailable"));
    await expect(invoke(request())).rejects.toThrow("unavailable");
    const result = await invoke(request());
    expect(result.statusCode).toBe(200);
    expect(assertStudentCanAccessExam).toHaveBeenCalledWith(request().user, exam);
    expect(runCode).toHaveBeenCalledOnce();
  });

  it("returns controlled 503 service unavailable when Docker socket is missing", async () => {
    const enoentErr = new Error("connect ENOENT /var/run/docker.sock");
    enoentErr.code = "ENOENT";
    runCode.mockRejectedValueOnce(enoentErr);

    await expect(invoke(request())).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining("Code execution service is temporarily unavailable"),
    });
    // Ensure student's submission wasn't modified or duplicated
    expect(submissionFindOne).toHaveBeenCalledOnce();
  });

  it("returns controlled 503 when remote runner bridge is unavailable", async () => {
    isRemoteExecutionConfigured.mockReturnValue(true);
    runCodeRemotely.mockResolvedValueOnce({
      statusCode: 503,
      result: { ok: false, output: "Code execution service is temporarily unavailable. Please try again later.", exitCode: -1, executionTime: 0 },
    });

    await expect(invoke(request())).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining("temporarily unavailable"),
    });
    expect(runCode).not.toHaveBeenCalled();
  });

  it("executes successfully via remote execution bridge when configured", async () => {
    isRemoteExecutionConfigured.mockReturnValue(true);
    runCodeRemotely.mockResolvedValueOnce({
      statusCode: 200,
      result: { ok: true, output: "hello from bridge\n", exitCode: 0, executionTime: 120, timedOut: false },
    });

    const result = await invoke(request());
    expect(result.statusCode).toBe(200);
    expect(result.body.data.output).toBe("hello from bridge\n");
    expect(result.body.data.ok).toBe(true);
    expect(runCodeRemotely).toHaveBeenCalledWith("python", "print(42)", "");
    expect(runCode).not.toHaveBeenCalled();
  });

  it("executes python via Azure dynamic sessions when configured", async () => {
    isAzureSessionsConfigured.mockReturnValue(true);
    runPythonInAzureSession.mockResolvedValueOnce({
      ok: true,
      output: "Azure output\n",
      exitCode: 0,
      executionTime: 85,
      timedOut: false,
    });

    const result = await invoke(request());
    expect(result.statusCode).toBe(200);
    expect(result.body.data.output).toBe("Azure output\n");
    expect(runPythonInAzureSession).toHaveBeenCalledWith(
      `student-1-${exam._id}-${questionId}`,
      "print(42)",
    );
    expect(runCode).not.toHaveBeenCalled();
  });

  it("handles execution timeout safely with timedOut flag without losing student code", async () => {
    runCode.mockResolvedValueOnce({
      ok: false,
      output: "Infinite loop\n[Execution timed out after 10s]",
      exitCode: -1,
      executionTime: 10005,
      timedOut: true,
    });

    const result = await invoke(request());
    expect(result.statusCode).toBe(200);
    expect(result.body.data.timedOut).toBe(true);
    expect(result.body.data.ok).toBe(false);
    expect(result.body.data.output).toContain("[Execution timed out");
  });
});
