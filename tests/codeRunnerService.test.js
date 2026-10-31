import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/DockerService.js", () => ({
  resolvedImage: "exam-sandbox:test",
}));

const { runCode } = await import("../services/CodeRunnerService.js");

function encodeLog(text) {
  const payload = Buffer.from(text);
  const frame = Buffer.alloc(8 + payload.length);
  frame[0] = 1;
  frame.writeUInt32BE(payload.length, 4);
  payload.copy(frame, 8);
  return frame;
}

function createDockerHarness() {
  const container = {
    start: vi.fn().mockResolvedValue(undefined),
    wait: vi.fn().mockResolvedValue({ StatusCode: 0 }),
    logs: vi.fn().mockResolvedValue(encodeLog("42")),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const docker = {
    createContainer: vi.fn().mockResolvedValue(container),
  };
  return { docker, container };
}

describe("code runner sandbox", () => {
  beforeEach(() => vi.clearAllMocks());

  it("runs as an unprivileged user in a bounded networkless container", async () => {
    const { docker, container } = createDockerHarness();
    const result = await runCode("python", "print(42)", "", { docker });

    const options = docker.createContainer.mock.calls[0][0];
    expect(options.User).toBe("1000:1000");
    expect(options.HostConfig).toMatchObject({
      Memory: 256 * 1024 * 1024,
      MemorySwap: 256 * 1024 * 1024,
      NetworkMode: "none",
      PidsLimit: 64,
      ReadonlyRootfs: true,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges:true"],
      LogConfig: {
        Type: "json-file",
        Config: { "max-size": "256k", "max-file": "1" },
      },
    });
    expect(options.HostConfig.Tmpfs["/tmp"]).toContain("nosuid,nodev");
    expect(options.Cmd.join(" ")).toContain("cHJpbnQoNDIp");
    expect(result).toMatchObject({ ok: true, stdout: "42", stderr: "", output: "42", exitCode: 0 });
    expect(container.remove).toHaveBeenCalledWith({ force: true });
  });

  it("rejects oversized input without starting a container", async () => {
    const { docker } = createDockerHarness();
    const result = await runCode("python", "print(42)", "x".repeat(20_001), { docker });
    expect(result.ok).toBe(false);
    expect(docker.createContainer).not.toHaveBeenCalled();
  });

  it("redirects standard input to the compiled program, not the compiler", async () => {
    const { docker } = createDockerHarness();
    await runCode("c", "int main(void) { return 0; }", "student input\n", { docker });
    const shell = docker.createContainer.mock.calls[0][0].Cmd.join(" ");
    expect(shell).toContain("gcc main.c -o app && ./app < /tmp/run/stdin.txt");
    expect(shell).not.toContain("gcc main.c -o app < /tmp/run/stdin.txt");
  });

  it("throws 503 AppError when Docker socket is missing or daemon is unreachable", async () => {
    const enoentErr = new Error("connect ENOENT /var/run/docker.sock");
    enoentErr.code = "ENOENT";
    const docker = {
      createContainer: vi.fn().mockRejectedValue(enoentErr),
    };

    await expect(runCode("python", "print(42)", "", { docker })).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining("Docker daemon is unavailable"),
    });
  });

  it("reports a missing sandbox image instead of masking it as an execution failure", async () => {
    const missingImage = new Error("No such image");
    missingImage.statusCode = 404;
    const docker = {
      createContainer: vi.fn().mockRejectedValue(missingImage),
    };

    await expect(runCode("python", "print(42)", "", { docker })).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining("exam-sandbox:test sandbox image is missing"),
    });
  });

  it("throws 503 AppError when ENABLE_DOCKER_SANDBOX is false and no docker client passed", async () => {
    const originalEnv = process.env.ENABLE_DOCKER_SANDBOX;
    process.env.ENABLE_DOCKER_SANDBOX = "false";
    try {
      await expect(runCode("python", "print(42)", "")).rejects.toMatchObject({
        statusCode: 503,
        message: expect.stringContaining("disabled"),
      });
    } finally {
      process.env.ENABLE_DOCKER_SANDBOX = originalEnv;
    }
  });

  it("handles container timeout safely and marks timedOut true", async () => {
    const container = {
      start: vi.fn().mockResolvedValue(undefined),
      wait: vi.fn().mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 500))),
      logs: vi.fn().mockResolvedValue(encodeLog("partial output")),
      kill: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    const docker = {
      createContainer: vi.fn().mockResolvedValue(container),
    };

    const originalTimeout = process.env.CODE_RUNNER_TIMEOUT_MS;
    process.env.CODE_RUNNER_TIMEOUT_MS = "20";
    try {
      const result = await runCode("python", "while True: pass", "", { docker, timeoutMs: 20 });
      expect(result.timedOut).toBe(true);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("[Execution timed out");
      expect(result.output).toBe("partial output");
      expect(container.remove).toHaveBeenCalledWith({ force: true });
    } finally {
      process.env.CODE_RUNNER_TIMEOUT_MS = originalTimeout;
    }
  });
});
