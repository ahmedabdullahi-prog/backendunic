// backend/services/CodeRunnerService.js
//
// Real, isolated, one-shot code execution for the Coding Lab ("lab" question
// type). This is separate from DockerService.js's long-lived terminal
// sessions (Terminal Lab) — here we spin up one container per Run click,
// capture stdout/stderr, then destroy it.
//
// Requires the same sandbox image used by DockerService (must contain
// python3, gcc/g++, mono or dotnet-script for C#, and node). If your image
// doesn't have one of these runtimes yet, add it to the Dockerfile — this
// service assumes they exist on PATH.

import { AppError } from "../utils/AppError.js";

import { resolvedImage } from "./DockerService.js";
import { createDockerClient } from "./dockerClient.js";

export const SANDBOX_IMAGE = "exam-sandbox:latest";
export const TIMEOUT_MS = Number(process.env.CODE_RUNNER_TIMEOUT_MS || 10_000);
export const MAX_OUTPUT_CHARS = Number(process.env.CODE_RUNNER_MAX_OUTPUT_CHARS || 20_000);
export const MAX_CODE_CHARS = Number(process.env.CODE_RUNNER_MAX_CODE_CHARS || 50_000);
export const MAX_STDIN_CHARS = 20_000;

const DOCKER_UNAVAILABLE_CODES = new Set([
  "EACCES",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOENT",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
]);

function getDockerUnavailableError(error, image, creatingContainer = false) {
  const statusCode = error.statusCode || error.status;
  if (statusCode === 404) {
    return creatingContainer
      ? new AppError(
        `The ${image} sandbox image is missing. Build it from Dockerfile.sandbox before running code.`,
        503,
      )
      : new AppError("The sandbox container disappeared before execution completed.", 503);
  }

  if (
    DOCKER_UNAVAILABLE_CODES.has(error.code) ||
    DOCKER_UNAVAILABLE_CODES.has(error.cause?.code) ||
    /docker daemon not connected|connect e(?:connrefused|noent|acces)/i.test(error.message || "")
  ) {
    return new AppError(
      "Docker daemon is unavailable. Start Docker Desktop and verify its configured endpoint, then retry.",
      503,
    );
  }

  return null;
}

// Each entry: the file the student's code is written to, and the shell
// command used to build/run it. Kept as plain shell strings (not arrays)
// so multi-step commands like "compile && run" are trivial to express.
export const LANGUAGE_CONFIG = {
  python: {
    filename: "main.py",
    run: "python3 main.py",
  },
  javascript: {
    filename: "main.js",
    run: "node main.js",
  },
  c: {
    filename: "main.c",
    run: "gcc main.c -o app && ./app",
  },
  cpp: {
    filename: "main.cpp",
    run: "g++ main.cpp -o app && ./app",
  },
  csharp: {
    filename: "Program.cs",
    // mcs (Mono C# compiler) is the most commonly available option in slim
    // sandbox images. Swap for `dotnet run` if your image uses the SDK instead.
    run: "mcs Program.cs -out:Program.exe && mono Program.exe",
  },
};

export const SUPPORTED_LANGUAGES = Object.keys(LANGUAGE_CONFIG);

export function validateCodeRequest(language, code) {
  const config = LANGUAGE_CONFIG[language];
  if (!config) {
    return { ok: false, statusCode: 400, message: `Unsupported language: ${language}` };
  }
  if (typeof code !== "string" || code.length === 0) {
    return { ok: false, statusCode: 400, message: "No code provided." };
  }
  if (code.length > MAX_CODE_CHARS) {
    return { ok: false, statusCode: 413, message: "Code exceeds the maximum allowed length." };
  }
  return { ok: true };
}

/**
 * Run student code once, inside a fresh, network-less, resource-capped
 * container, and return captured output.
 * @returns {Promise<{ok: boolean, stdout: string, stderr: string, output: string}>}
 */
export const runCode = async (language, code, stdin = "", options = {}) => {
  const config = LANGUAGE_CONFIG[language];
  const validation = validateCodeRequest(language, code);
  if (!validation.ok) {
    if (!config) throw new Error(validation.message);
    return { ok: false, output: validation.message, exitCode: -1, executionTime: 0 };
  }
  if (typeof stdin !== "string" || stdin.length > MAX_STDIN_CHARS) {
    return { ok: false, output: "Input exceeds the maximum allowed length.", exitCode: -1, executionTime: 0 };
  }

  if (
    process.env.ENABLE_DOCKER_SANDBOX === "false" &&
    !options.docker &&
    !process.env.DOCKER_HOST &&
    !process.env.DOCKER_SOCKET_PATH
  ) {
    throw new AppError("Code execution runner is disabled in this environment.", 503);
  }

  const docker = options.docker || createDockerClient();
  const image = options.image || resolvedImage || SANDBOX_IMAGE;
  const runDir = "/tmp/run";
  // Base64-encode the student's code so we never have to worry about
  // escaping quotes/backticks/newlines when building the shell command.
  const b64 = Buffer.from(code, "utf8").toString("base64");
  // Base64-encode stdin so we can pipe it safely into the program.
  const stdinB64 = stdin ? Buffer.from(stdin, "utf8").toString("base64") : "";
  const stdinSetup = stdinB64
    ? `echo '${stdinB64}' | base64 -d > /tmp/run/stdin.txt && `
    : "";
  let runWithStdin = config.run;
  if (stdinB64) {
    // For compiled languages, stdin belongs to the executable after `&&`,
    // not to the compiler. Interpreted commands receive it directly.
    runWithStdin = config.run.includes("&&")
      ? config.run.replace(/&&\s*([^&]+)$/, "&& $1 < /tmp/run/stdin.txt")
      : `${config.run} < /tmp/run/stdin.txt`;
  }
  const script =
    `mkdir -p ${runDir} && cd ${runDir} && ` +
    `echo '${b64}' | base64 -d > ${config.filename} && ` +
    stdinSetup +
    runWithStdin;

  let container;
  try {
    container = await docker.createContainer({
      Image: image,
      Cmd: ["bash", "-c", script],
      Tty: false, // keep stdout/stderr multiplexed so we can demux both streams below
      User: "1000:1000",
      HostConfig: {
        Memory: 256 * 1024 * 1024,
        MemorySwap: 256 * 1024 * 1024,
        NanoCpus: 1_000_000_000,
        NetworkMode: "none",
        PidsLimit: 64,
        ReadonlyRootfs: true,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges:true"],
        Tmpfs: {
          "/tmp": "rw,nosuid,nodev,exec,size=64m,uid=1000,gid=1000",
        },
        LogConfig: {
          Type: "json-file",
          Config: { "max-size": "256k", "max-file": "1" },
        },
        AutoRemove: false,
      },
      WorkingDir: runDir,
    });
  } catch (err) {
    const unavailableError = getDockerUnavailableError(err, image, true);
    if (unavailableError) throw unavailableError;
    throw err;
  }

  let stdout = "";
  let stderr = "";
  let timedOut = false;
  const timeoutMs = options.timeoutMs ?? Number(process.env.CODE_RUNNER_TIMEOUT_MS || TIMEOUT_MS);
  let exitCode = 0;
  const startTime = Date.now();

  try {
    await container.start();

    let timer;
    const waitPromise = container.wait();
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error("timeout"));
      }, timeoutMs);
    });

    try {
      const waitResult = await Promise.race([waitPromise, timeoutPromise]);
      exitCode = waitResult?.StatusCode ?? 0;
    } catch (error) {
      if (!timedOut) throw error;
      try {
        await container.kill();
      } catch (killError) {
        if (![404, 409].includes(killError.statusCode || killError.status)) {
          throw killError;
        }
      }
    } finally {
      clearTimeout(timer);
    }

    const logBuffer = await container.logs({ stdout: true, stderr: true, follow: false });
    ({ stdout, stderr } = demuxLogs(logBuffer));
  } catch (err) {
    const unavailableError = getDockerUnavailableError(err, image);
    if (unavailableError) throw unavailableError;
    throw err;
  } finally {
    if (container) {
      try {
        await container.remove({ force: true });
      } catch (removeError) {
        if ((removeError.statusCode || removeError.status) !== 404) {
          console.error("[CodeRunner] Sandbox container cleanup failed.", {
            code: removeError.code || "DOCKER_ERROR",
            statusCode: removeError.statusCode || removeError.status || null,
          });
          throw new AppError("Sandbox container cleanup failed; the execution result was discarded.", 503);
        }
      }
    }
  }

  const executionTime = Date.now() - startTime;

  if (timedOut) {
    return {
      ok: false,
      stdout,
      stderr: `${stderr}${stderr ? "\n" : ""}[Execution timed out after ${timeoutMs}ms]`,
      output: stdout,
      exitCode: -1,
      executionTime,
      timedOut: true,
    };
  }

  if (stdout.length > MAX_OUTPUT_CHARS) stdout = stdout.slice(0, MAX_OUTPUT_CHARS) + "\n... [output truncated]";
  if (stderr.length > MAX_OUTPUT_CHARS) stderr = stderr.slice(0, MAX_OUTPUT_CHARS) + "\n... [output truncated]";

  // Return empty string when there is no output — never fake "(no output)".
  return { ok: exitCode === 0, stdout, stderr, output: stdout, exitCode, executionTime };
}

// Docker multiplexes stdout/stderr with an 8-byte header per frame when
// Tty: false — same demux logic as DockerService.js's execQuiet().
export function demuxLogs(buffer) {
  let i = 0;
  let stdout = "";
  let stderr = "";
  while (i < buffer.length) {
    if (i + 8 > buffer.length) break;
    const size = buffer.readUInt32BE(i + 4);
    const chunk = buffer.slice(i + 8, i + 8 + size).toString("utf8");
    if (buffer[i] === 2) stderr += chunk;
    else stdout += chunk;
    i += 8 + size;
  }
  return { stdout, stderr };
}
