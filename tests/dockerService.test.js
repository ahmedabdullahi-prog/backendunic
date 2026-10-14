import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const dockerMocks = vi.hoisted(() => ({
  inspectImage: vi.fn(),
  createContainer: vi.fn(),
}));

vi.mock("dockerode", () => ({
  default: class Docker {
    constructor() {
      return {
        getImage: () => ({ inspect: dockerMocks.inspectImage }),
        createContainer: dockerMocks.createContainer,
      };
    }
  },
}));

async function loadDockerService() {
  vi.resetModules();
  return import("../services/DockerService.js");
}

describe("Docker lab sandbox image and session setup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DOCKER_POOL_SIZE", "0");
    dockerMocks.inspectImage.mockResolvedValue({ Id: "image-id" });
  });

  it("uses the configured image tag and initializes an unprivileged student session", async () => {
    const setupCommands = [];
    const container = {
      start: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
      exec: vi.fn(async (options) => {
        setupCommands.push(options);
        const stream = new EventEmitter();
        return {
          start: vi.fn(async () => {
            setImmediate(() => stream.emit("end"));
            return stream;
          }),
          inspect: vi.fn().mockResolvedValue({ ExitCode: 0 }),
        };
      }),
    };
    dockerMocks.createContainer.mockResolvedValue(container);
    const originalSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((callback, delay, ...args) => (
      delay > 60_000 ? { unref() {} } : originalSetTimeout(callback, delay, ...args)
    ));

    const dockerService = await loadDockerService();
    await dockerService.ensureSandboxImage();
    const sessionId = await dockerService.createSession("student-1", "exam-1");

    expect(sessionId).toBeTruthy();
    expect(dockerMocks.inspectImage).toHaveBeenCalledOnce();
    expect(dockerMocks.createContainer).toHaveBeenCalledWith(expect.objectContaining({
      Image: "exam-sandbox:latest",
      User: "student",
      HostConfig: expect.objectContaining({
        NetworkMode: "none",
        Memory: 256 * 1024 * 1024,
      }),
    }));
    expect(setupCommands[0]).toMatchObject({ User: "root" });
    expect(setupCommands[0].Cmd[2]).toContain("id -u student >/dev/null 2>&1 || useradd");
    expect(setupCommands[0].Cmd[2]).toContain("/home/student/projects/python");
  });

  it("does not fall back to an unconfigured image when the expected tag is missing", async () => {
    dockerMocks.inspectImage.mockRejectedValue({ statusCode: 404 });
    const dockerService = await loadDockerService();

    await expect(dockerService.ensureSandboxImage()).rejects.toThrow(
      "exam-sandbox:latest is required for Linux and code labs",
    );
    expect(dockerMocks.createContainer).not.toHaveBeenCalled();
    await expect(dockerService.createSession("student-1", "exam-1")).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(dockerMocks.createContainer).not.toHaveBeenCalled();
  });

  it("can verify the runner image without pre-warming Linux terminal sessions", async () => {
    vi.stubEnv("DOCKER_POOL_SIZE", "1");
    const dockerService = await loadDockerService();

    await dockerService.ensureSandboxImage({ warmPool: false });

    expect(dockerMocks.inspectImage).toHaveBeenCalledOnce();
    expect(dockerMocks.createContainer).not.toHaveBeenCalled();
  });

  it("removes a container when its setup command fails instead of returning a broken session", async () => {
    const stream = new EventEmitter();
    const container = {
      start: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
      exec: vi.fn().mockResolvedValue({
        start: vi.fn(async () => {
          setImmediate(() => stream.emit("end"));
          return stream;
        }),
        inspect: vi.fn().mockResolvedValue({ ExitCode: 1 }),
      }),
    };
    dockerMocks.createContainer.mockResolvedValue(container);

    const dockerService = await loadDockerService();
    await dockerService.ensureSandboxImage();
    await expect(dockerService.createSession("student-1", "exam-1")).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining("Sandbox session setup failed"),
    });
    expect(container.remove).toHaveBeenCalledWith({ force: true });
    expect(dockerService.getActiveSessions()).toEqual([]);
  });
});
