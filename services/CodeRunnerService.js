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

import Docker from "dockerode";

import { resolvedImage } from "./DockerService.js";

export const SANDBOX_IMAGE = "exam-sandbox:latest";
export const TIMEOUT_MS = Number(process.env.CODE_RUNNER_TIMEOUT_MS || 10_000);
export const MAX_OUTPUT_CHARS = Number(process.env.CODE_RUNNER_MAX_OUTPUT_CHARS || 20_000);
export const MAX_CODE_CHARS = Number(process.env.CODE_RUNNER_MAX_CODE_CHARS || 50_000);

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
    run: "gcc main.c -o app 2>&1 && ./app",
  },
  cpp: {
    filename: "main.cpp",
    run: "g++ main.cpp -o app 2>&1 && ./app",
  },
  csharp: {
    filename: "Program.cs",
    // mcs (Mono C# compiler) is the most commonly available option in slim
    // sandbox images. Swap for `dotnet run` if your image uses the SDK instead.
    run: "mcs Program.cs -out:Program.exe 2>&1 && mono Program.exe",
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
 * @returns {Promise<{ok: boolean, output: string}>}
 */
export const runCode = async (language, code, stdin = "", options = {}) => {
  const config = LANGUAGE_CONFIG[language];
  const validation = validateCodeRequest(language, code);
  if (!validation.ok) {
    if (!config) throw new Error(validation.message);
    return { ok: false, output: validation.message, exitCode: -1, executionTime: 0 };
  }

  const docker = options.docker || new Docker({ socketPath: process.env.DOCKER_SOCKET_PATH || "/var/run/docker.sock" });
  const image = options.image || resolvedImage;
  const runDir = "/tmp/run";
  // Base64-encode the student's code so we never have to worry about
  // escaping quotes/backticks/newlines when building the shell command.
  const b64 = Buffer.from(code, "utf8").toString("base64");
  // Base64-encode stdin so we can pipe it safely into the program.
  const stdinB64 = stdin ? Buffer.from(stdin, "utf8").toString("base64") : "";
  const stdinSetup = stdinB64
    ? `echo '${stdinB64}' | base64 -d > /tmp/run/stdin.txt && `
    : "";
  const runWithStdin = stdinB64
    ? config.run.replace(/^(\S+)/, "$1 < /tmp/run/stdin.txt")
    : config.run;
  const script =
    `mkdir -p ${runDir} && cd ${runDir} && ` +
    `echo '${b64}' | base64 -d > ${config.filename} && ` +
    stdinSetup +
    `(${runWithStdin}) 2>&1`;

  console.log("[CodeRunner DEBUG] lang:", language, "| image:", image);

  const container = await docker.createContainer({
    Image: image,
    Cmd: ["bash", "-c", script],
    Tty: false, // keep stdout/stderr multiplexed so we can demux both streams below
    // ✅ FIX: Run as root to avoid "permission denied" errors.
    // The Dockerfile sets USER student by default, but the student user
    // may not have write access to /tmp/run. DockerService.createSession()
    // already uses User: "root" — this must match.
    User: "root",
    HostConfig: {
      Memory: 256 * 1024 * 1024,
      NanoCpus: 1_000_000_000,
      NetworkMode: "none",
      PidsLimit: 64,
      AutoRemove: false,
    },
    WorkingDir: runDir,
  });

  let output = "";
  let timedOut = false;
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
      }, TIMEOUT_MS);
    });

    try {
      const waitResult = await Promise.race([waitPromise, timeoutPromise]);
      exitCode = waitResult.StatusCode || 0;
    } catch {
      if (timedOut) {
        try {
          await container.kill();
        } catch {
          /* already stopped */
        }
      }
    } finally {
      clearTimeout(timer);
    }

    const logBuffer = await container.logs({ stdout: true, stderr: true, follow: false });
    output = demuxLogs(logBuffer);
  } finally {
    try {
      await container.remove({ force: true });
    } catch {
      /* best effort cleanup */
    }
  }

  const executionTime = Date.now() - startTime;

  if (timedOut) {
    return {
      ok: false,
      output: (output || "") + "\n[Execution timed out after 10s]",
      exitCode: -1,
      executionTime,
      timedOut: true,
    };
  }

  if (output.length > MAX_OUTPUT_CHARS) {
    output = output.slice(0, MAX_OUTPUT_CHARS) + "\n... [output truncated]";
  }

  // Return empty string when there is no output — never fake "(no output)".
  return { ok: exitCode === 0, output, exitCode, executionTime };
}

// Docker multiplexes stdout/stderr with an 8-byte header per frame when
// Tty: false — same demux logic as DockerService.js's execQuiet().
function demuxLogs(buffer) {
  let i = 0;
  let out = "";
  while (i < buffer.length) {
    if (i + 8 > buffer.length) break;
    const size = buffer.readUInt32BE(i + 4);
    out += buffer.slice(i + 8, i + 8 + size).toString("utf8");
    i += 8 + size;
  }
  return out;
}
