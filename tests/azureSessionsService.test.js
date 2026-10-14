import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock @azure/identity before importing AzureSessionsService
vi.mock("@azure/identity", () => {
  return {
    DefaultAzureCredential: vi.fn().mockImplementation(() => ({
      getToken: vi.fn().mockResolvedValue({
        token: "mock-azure-token-xyz123",
        expiresOnTimestamp: Date.now() + 3600 * 1000,
      }),
    })),
  };
});

import {
  isAzureSessionsConfigured,
  runPythonInAzureSession,
  _setCredential,
} from "../services/AzureSessionsService.js";

describe("AzureSessionsService", () => {
  const ORIGINAL_ENV = process.env;
  const TEST_POOL_ENDPOINT =
    "https://swedencentral.dynamicsessions.io/subscriptions/41ed4136-015b-4488-b103-2f63622479b3/resourceGroups/unicore-rg/sessionPools/unicore-code-pool";

  let mockGetToken;

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();

    mockGetToken = vi.fn().mockResolvedValue({
      token: "mock-azure-token-xyz123",
      expiresOnTimestamp: Date.now() + 3600 * 1000,
    });

    _setCredential({
      getToken: mockGetToken,
    });
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
    _setCredential(null);
  });

  describe("isAzureSessionsConfigured", () => {
    it("returns false when AZURE_SESSION_POOL_ENDPOINT is not set", () => {
      delete process.env.AZURE_SESSION_POOL_ENDPOINT;
      expect(isAzureSessionsConfigured()).toBe(false);
    });

    it("returns true when AZURE_SESSION_POOL_ENDPOINT is set", () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;
      expect(isAzureSessionsConfigured()).toBe(true);
    });
  });

  describe("runPythonInAzureSession", () => {
    it("rejects empty code without making an API call", async () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;
      const result = await runPythonInAzureSession("user123", "   ");
      expect(result.ok).toBe(false);
      expect(result.output).toBe("No code provided.");
    });

    it("rejects code exceeding maximum length limit", async () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;
      const oversizedCode = "a".repeat(50_001);
      const result = await runPythonInAzureSession("user123", oversizedCode);
      expect(result.ok).toBe(false);
      expect(result.output).toContain("exceeds the maximum allowed length");
    });

    it("executes Python code successfully via Azure API", async () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;

      const mockResponseBody = {
        $id: "1",
        properties: {
          $id: "2",
          status: "Succeeded",
          stdout: "Hello from Azure Dynamic Sessions!\n",
          stderr: "",
          executionResult: "Hello from Azure Dynamic Sessions!",
          executionTimeInMilliseconds: 150,
        },
      };

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockResponseBody,
      });

      const result = await runPythonInAzureSession("user123", "print('Hello from Azure Dynamic Sessions!')");

      expect(result.ok).toBe(true);
      expect(result.output).toBe("Hello from Azure Dynamic Sessions!\n");
      expect(result.stdout).toBe("Hello from Azure Dynamic Sessions!\n");
      expect(result.stderr).toBe("");
      expect(result.exitCode).toBe(0);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [callUrl, callOptions] = fetchSpy.mock.calls[0];

      expect(callUrl).toContain(TEST_POOL_ENDPOINT);
      expect(callUrl).toContain("/executions?");
      expect(callUrl).toContain("api-version=2025-10-02-preview");
      expect(callUrl).toContain("identifier=user123");

      expect(callOptions.method).toBe("POST");
      expect(callOptions.headers.Authorization).toBe("Bearer mock-azure-token-xyz123");
      expect(callOptions.headers["Content-Type"]).toBe("application/json");

      const bodyObj = JSON.parse(callOptions.body);
      expect(bodyObj.code).toBe("print('Hello from Azure Dynamic Sessions!')");
      expect(bodyObj.codeInputType).toBe("inline");
      expect(bodyObj.executionType).toBe("synchronous");
      expect(bodyObj.properties).toBeUndefined();
    });

    it("parses the actual synchronous result envelope returned by Azure", async () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          identifier: "session-id",
          executionType: "synchronous",
          status: "Succeeded",
          result: {
            stdout: "UNICORE_STDOUT_OK\n5\n",
            stderr: "",
            executionResult: "",
            executionTimeInMilliseconds: "150",
          },
        }),
      });

      const result = await runPythonInAzureSession(
        "user123",
        'print("UNICORE_STDOUT_OK")\nprint(2 + 3)',
      );

      expect(result).toMatchObject({
        ok: true,
        stdout: "UNICORE_STDOUT_OK\n5\n",
        stderr: "",
        output: "UNICORE_STDOUT_OK\n5\n",
        exitCode: 0,
        executionTime: 150,
        executionStatus: "succeeded",
      });
      expect(result.serviceLatency).toEqual(expect.any(Number));
    });

    it("handles Python execution failure / stderr cleanly", async () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;

      const mockResponseBody = {
        properties: {
          status: "Failed",
          stdout: "before error\n",
          stderr: "ZeroDivisionError: division by zero\n",
        },
      };

      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockResponseBody,
      });

      const result = await runPythonInAzureSession("user123", "1 / 0");

      expect(result.ok).toBe(false);
      expect(result.stdout).toBe("before error\n");
      expect(result.stderr).toBe("ZeroDivisionError: division by zero\n");
      expect(result.output).toBe("before error\nZeroDivisionError: division by zero\n");
      expect(result.exitCode).toBe(1);
      expect(result.executionStatus).toBe("failed");
    });

    it("truncates output when output exceeds maxOutputChars", async () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;

      const longOutput = "x".repeat(500);
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          properties: { status: "Succeeded", stdout: longOutput },
        }),
      });

      const result = await runPythonInAzureSession("user123", "print('x'*500)", {
        maxOutputChars: 100,
      });

      expect(result.ok).toBe(true);
      expect(result.output.length).toBeLessThan(200);
      expect(result.output).toContain("... [output truncated]");
      expect(result.stdout).toContain("... [output truncated]");
      expect(result.stderr).toBe("");
    });

    it("handles network timeouts gracefully", async () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;

      vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => {
        const abortErr = new Error("The operation was aborted");
        abortErr.name = "AbortError";
        return Promise.reject(abortErr);
      });

      const result = await runPythonInAzureSession("user123", "import time; time.sleep(10)", {
        timeoutMs: 50,
      });

      expect(result.ok).toBe(false);
      expect(result.timedOut).toBe(true);
      expect(result.output).toContain("[Execution timed out");
    });

    it("throws a safe error on 401/403 auth failure without leaking tokens", async () => {
      process.env.AZURE_SESSION_POOL_ENDPOINT = TEST_POOL_ENDPOINT;

      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({ error: { message: "Access denied" } }),
      });

      await expect(
        runPythonInAzureSession("user123", "print(1)")
      ).rejects.toThrow("Code execution service authentication failed.");
    });
  });
});
