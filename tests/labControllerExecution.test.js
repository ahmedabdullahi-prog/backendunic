import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock dependencies
vi.mock("../services/AzureSessionsService.js", () => ({
  isAzureSessionsConfigured: vi.fn(),
  runPythonInAzureSession: vi.fn(),
}));

vi.mock("../services/ExecutionClientService.js", () => ({
  isRemoteExecutionConfigured: vi.fn(),
  runCodeRemotely: vi.fn(),
}));

vi.mock("../services/CodeRunnerService.js", () => ({
  SUPPORTED_LANGUAGES: ["python", "javascript", "c", "cpp", "csharp"],
  runCode: vi.fn(),
}));

vi.mock("../services/SqlLabService.js", () => ({
  runQuery: vi.fn(),
}));

import { executeCode } from "../controller/LabController.js";
import {
  isAzureSessionsConfigured,
  runPythonInAzureSession,
} from "../services/AzureSessionsService.js";
import {
  isRemoteExecutionConfigured,
  runCodeRemotely,
} from "../services/ExecutionClientService.js";
import { runCode } from "../services/CodeRunnerService.js";

describe("LabController executeCode routing", () => {
  let mockReq;
  let mockRes;

  beforeEach(() => {
    vi.clearAllMocks();

    mockReq = {
      user: { _id: "student123" },
      body: {},
    };

    mockRes = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
  });

  const runController = (req, res) =>
    new Promise((resolve, reject) => {
      res.json = vi.fn().mockImplementation((data) => {
        resolve();
      });
      executeCode(req, res, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

  it("routes Python code to Azure Dynamic Sessions when configured", async () => {
    mockReq.body = { language: "python", code: "print('hello')" };

    isAzureSessionsConfigured.mockReturnValue(true);
    runPythonInAzureSession.mockResolvedValue({
      ok: true,
      output: "hello\n",
      exitCode: 0,
      executionTime: 120,
    });

    await runController(mockReq, mockRes);

    expect(isAzureSessionsConfigured).toHaveBeenCalled();
    expect(runPythonInAzureSession).toHaveBeenCalledWith(
      expect.stringMatching(/^student123-/),
      "print('hello')"
    );
    expect(mockRes.status).toHaveBeenCalledWith(200);
    expect(mockRes.json).toHaveBeenCalledWith({
      status: "success",
      data: { ok: true, output: "hello\n", exitCode: 0, executionTime: 120 },
    });
  });

  it("never routes JavaScript code to Azure Python session pool", async () => {
    mockReq.body = { language: "javascript", code: "console.log('hi')" };

    isAzureSessionsConfigured.mockReturnValue(true);
    isRemoteExecutionConfigured.mockReturnValue(false);
    runCode.mockResolvedValue({
      ok: true,
      output: "hi\n",
      exitCode: 0,
      executionTime: 50,
    });

    await runController(mockReq, mockRes);

    expect(runPythonInAzureSession).not.toHaveBeenCalled();
    expect(runCode).toHaveBeenCalledWith("javascript", "console.log('hi')", "");
    expect(mockRes.status).toHaveBeenCalledWith(200);
  });

  it("falls back to remote execution bridge if Azure Python session throws error", async () => {
    mockReq.body = { language: "python", code: "print('hello')" };

    isAzureSessionsConfigured.mockReturnValue(true);
    runPythonInAzureSession.mockRejectedValue(new Error("Azure network timeout"));

    isRemoteExecutionConfigured.mockReturnValue(true);
    runCodeRemotely.mockResolvedValue({
      statusCode: 200,
      result: { ok: true, output: "hello\n", exitCode: 0, executionTime: 150 },
    });

    await runController(mockReq, mockRes);

    expect(runPythonInAzureSession).toHaveBeenCalled();
    expect(isRemoteExecutionConfigured).toHaveBeenCalled();
    expect(runCodeRemotely).toHaveBeenCalledWith("python", "print('hello')", "");
  });

  it("rejects unsupported languages with 400 error", async () => {
    mockReq.body = { language: "brainfuck", code: "+++" };

    await expect(runController(mockReq, mockRes)).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining("Unsupported language: brainfuck"),
    });
  });
});
