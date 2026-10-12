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
    expect(result).toMatchObject({ ok: true, output: "42", exitCode: 0 });
    expect(container.remove).toHaveBeenCalledWith({ force: true });
  });

  it("rejects oversized input without starting a container", async () => {
    const { docker } = createDockerHarness();
    const result = await runCode("python", "print(42)", "x".repeat(20_001), { docker });
    expect(result.ok).toBe(false);
    expect(docker.createContainer).not.toHaveBeenCalled();
  });
});
