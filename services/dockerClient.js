import Docker from "dockerode";

export function getDockerConnectionOptions({
  dockerHost = process.env.DOCKER_HOST,
  socketPath = process.env.DOCKER_SOCKET_PATH,
  platform = process.platform,
} = {}) {
  if (dockerHost?.startsWith("unix://")) {
    return { socketPath: dockerHost.slice("unix://".length) };
  }

  if (dockerHost?.startsWith("npipe://")) {
    return { socketPath: dockerHost.replace(/^npipe:\/\/+/i, "//") };
  }

  if (dockerHost) {
    const url = new URL(dockerHost.replace(/^tcp:/i, "http:"));
    if (!["http:", "https:"].includes(url.protocol)) {
      throw new Error("DOCKER_HOST must use tcp://, http://, https://, unix://, or npipe://.");
    }
    return {
      host: url.hostname,
      port: Number(url.port) || (url.protocol === "https:" ? 2376 : 2375),
      protocol: url.protocol.slice(0, -1),
    };
  }

  return {
    socketPath: socketPath || (
      platform === "win32" ? "//./pipe/docker_engine" : "/var/run/docker.sock"
    ),
  };
}

export function createDockerClient(options) {
  return new Docker(getDockerConnectionOptions(options));
}
