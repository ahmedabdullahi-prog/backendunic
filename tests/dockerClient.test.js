import { describe, expect, it } from "vitest";
import { getDockerConnectionOptions } from "../services/dockerClient.js";

describe("Docker endpoint selection", () => {
  it("uses the Docker Desktop named pipe by default on Windows", () => {
    expect(getDockerConnectionOptions({
      dockerHost: "",
      socketPath: "",
      platform: "win32",
    })).toEqual({ socketPath: "//./pipe/docker_engine" });
  });

  it("preserves explicit Docker socket paths", () => {
    expect(getDockerConnectionOptions({
      dockerHost: "",
      socketPath: "C:\\docker\\engine.sock",
      platform: "win32",
    })).toEqual({ socketPath: "C:\\docker\\engine.sock" });
  });

  it("normalizes an explicit Windows named-pipe endpoint", () => {
    expect(getDockerConnectionOptions({
      dockerHost: "npipe:////./pipe/docker_engine",
    })).toEqual({ socketPath: "//./pipe/docker_engine" });
  });

  it("supports unix sockets and HTTP Docker endpoints", () => {
    expect(getDockerConnectionOptions({ dockerHost: "unix:///var/run/docker.sock" }))
      .toEqual({ socketPath: "/var/run/docker.sock" });
    expect(getDockerConnectionOptions({ dockerHost: "tcp://127.0.0.1:2375" }))
      .toEqual({ host: "127.0.0.1", port: 2375, protocol: "http" });
  });
});
