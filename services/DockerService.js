// backend/services/DockerService.js
import Docker from "dockerode";
import { v4 as uuidv4 } from "uuid";
import { AppError } from "../utils/AppError.js";

function createDockerClient() {
  const dockerHost = process.env.DOCKER_HOST;
  if (dockerHost?.startsWith("unix://")) {
    return new Docker({ socketPath: dockerHost.slice("unix://".length) });
  }
  if (dockerHost) {
    const url = new URL(dockerHost.replace(/^tcp:/i, "http:"));
    return new Docker({
      host: url.hostname,
      port: Number(url.port) || 2375,
      protocol: url.protocol.replace(":", ""),
    });
  }
  return new Docker({ socketPath: process.env.DOCKER_SOCKET_PATH || "/var/run/docker.sock" });
}

const docker = createDockerClient();
const sessions = new Map();

const CONTAINER_IMAGE = "exam-sandbox:latest";
const SESSION_TTL_MS  = 3 * 60 * 60 * 1000; // 3 hours

// ── Pre-warmed container pool ──────────────────────────────────────────────
// Instead of creating a container on demand (adds 2-5s latency), we
// maintain a pool of ready-to-use sessions. On acquisition, a session is
// moved from the pool to the caller; the pool is refilled in the
// background. Pool size is tuned via DOCKER_POOL_SIZE (default: 20).
// For 5 000+ concurrent students: run multiple server instances behind a
// load balancer, each with its own pool. One Node process should reliably
// handle ~2 000 concurrent containers given enough host RAM/CPU.
const POOL_SIZE = parseInt(process.env.DOCKER_POOL_SIZE || "0", 10);

const warmPool  = [];  // array of ready sessionIds
let   poolFilling = false;

async function fillPool() {
  if (poolFilling) return;
  poolFilling = true;
  try {
    while (warmPool.length < POOL_SIZE) {
      // Use a generic studentId/examId for the pool slot; these are
      // overwritten with real values when the session is acquired.
      const sid = await createSession("__pool__", "__pool__");
      warmPool.push(sid);
      console.log(`[DockerPool] Warmed ${warmPool.length}/${POOL_SIZE} slots`);
    }
  } catch (err) {
    console.warn(`[DockerPool] Fill error (will retry later): ${err.message}`);
  } finally {
    poolFilling = false;
  }
}

/**
 * acquireSession(studentId, examId)
 * ----------------------------------
 * Returns a ready sessionId as fast as possible.
 * - If the pool has a pre-warmed slot, returns it instantly (~0ms) and
 *   kicks off a background pool refill.
 * - If the pool is empty (burst traffic), creates a new session on demand
 *   (~2-5s) without blocking the pool refill.
 */
export async function acquireSession(studentId, examId) {
  if (warmPool.length > 0) {
    const sessionId = warmPool.shift();
    // Re-tag the session with the real student/exam
    const session = sessions.get(sessionId);
    if (session) {
      session.studentId = String(studentId);
      session.examId    = String(examId);
    }
    // Refill pool in background — don’t await
    setImmediate(() => fillPool().catch(() => {}));
    console.log(`[DockerPool] Assigned pooled session ${sessionId} to student ${studentId}. Pool: ${warmPool.length}/${POOL_SIZE}`);
    return sessionId;
  }
  // Pool empty — direct creation (happens during burst above pool capacity)
  console.warn(`[DockerPool] Pool empty, creating session directly for student ${studentId}`);
  return createSession(studentId, examId);
}

// ✅ FIX 2: Track which image is actually available.
// The old code had:
//   Image: CONTAINER_IMAGE === "exam-sandbox:latest" ? "ubuntu:22.04" : CONTAINER_IMAGE
// CONTAINER_IMAGE is *always* "exam-sandbox:latest", so that ternary always
// resolved to "ubuntu:22.04" — your custom Dockerfile (with python3, gcc, node…)
// was NEVER used. This module-level variable is set by ensureSandboxImage()
// and then read by createSession().
export let resolvedImage = null;

// ─── Ensure the sandbox image exists + start pool ───────────────────────────
export async function ensureSandboxImage({ warmPool = true } = {}) {
  try {
    await docker.getImage(CONTAINER_IMAGE).inspect();
    resolvedImage = CONTAINER_IMAGE; // ✅ custom image found — use it
    console.log(`[DockerService] Image ${CONTAINER_IMAGE} ready.`);
  } catch (error) {
    resolvedImage = null;
    if (error.statusCode === 404 || error.status === 404) {
      throw new Error(
        `${CONTAINER_IMAGE} is required for Linux and code labs. Build it with: docker build -t ${CONTAINER_IMAGE} -f Dockerfile.sandbox .`,
      );
    }
    throw error;
  }
  // Pre-warm the container pool so students get instant (~0ms) sessions
  if (!warmPool) {
    console.log("[DockerPool] Linux Terminal is disabled; skipping pool pre-warm.");
  } else if (POOL_SIZE > 0) {
    console.log(`[DockerPool] Starting pre-warm (${POOL_SIZE} slots)…`);
    fillPool().catch(err =>
      console.warn("[DockerPool] Initial fill failed:", err.message)
    );
  } else {
    console.log("[DockerPool] Pre-warm disabled.");
  }
}

// ─── Create a container for a student ───────────────────────────────────────
export async function createSession(studentId, examId) {
  if (!resolvedImage) {
    try {
      await ensureSandboxImage();
    } catch (error) {
      console.error(`[DockerService] Sandbox initialization failed: ${error.message}`);
      throw new AppError(
        "The isolated lab sandbox is unavailable. Verify Docker daemon access and the exam-sandbox:latest image.",
        503,
      );
    }
    if (!resolvedImage) {
      throw new AppError("The isolated lab image is unavailable. Contact your administrator.", 503);
    }
  }
  const sessionId = uuidv4();

  const container = await docker.createContainer({
    // ✅ FIX 2: Use resolvedImage (set by ensureSandboxImage at startup).
    // Previously always "ubuntu:22.04" regardless of what was built.
    Image: resolvedImage,
    name:  `exam-${sessionId.slice(0, 8)}`,
    Cmd:   ["/bin/bash"],
    Tty:        true,
    OpenStdin:  true,
    StdinOnce:  false,
    HostConfig: {
      Memory:      256 * 1024 * 1024,
      NanoCpus:    500_000_000,
      NetworkMode: "none",
      AutoRemove:  false,
      PidsLimit:   50,
      ReadonlyRootfs: false,
      Tmpfs: { "/tmp": "size=64m" },
    },
    WorkingDir: "/home/student",
    Env: [
      "HOME=/home/student",
      "TERM=xterm-256color",
      `STUDENT_ID=${studentId}`,
    ],
    User: "student",
  });

  try {
    await container.start();

    // The image already defines the student account; keep setup idempotent.
    const setupResult = await execQuiet(container, [
      "bash",
      "-c",
      [
        "id -u student >/dev/null 2>&1 || useradd -m -s /bin/bash student",
        "mkdir -p /home/student/projects/web /home/student/projects/python /home/student/projects/c /home/student/projects/database /home/student/scripts /home/student/notes",
        "echo '#!/bin/bash\\n# Your shell script here' > /home/student/scripts/run.sh",
        "echo '# Your Python solution' > /home/student/projects/python/main.py",
        "echo '<!-- Your HTML project -->' > /home/student/projects/web/index.html",
        "echo '/* Your CSS */' > /home/student/projects/web/style.css",
        "echo '#include <stdio.h>\\nint main() { return 0; }' > /home/student/projects/c/main.c",
        "chmod +x /home/student/scripts/run.sh",
        "chown -R student:student /home/student",
      ].join(" && "),
    ]);
    if (setupResult.exitCode !== 0) {
      throw new AppError(
        `Sandbox session setup failed: ${setupResult.stderr || setupResult.stdout || `exit ${setupResult.exitCode}`}`,
        503,
      );
    }
  } catch (error) {
    try {
      await container.remove({ force: true });
    } catch (cleanupError) {
      console.error(`[DockerService] Failed to remove incomplete container: ${cleanupError.message}`);
    }
    throw error;
  }

  sessions.set(sessionId, {
    container,
    studentId: String(studentId),
    examId:    String(examId),
    createdAt: Date.now(),
    cwd: "/home/student",
  });

  // Auto-cleanup after TTL
  setTimeout(() => stopSession(sessionId).catch(() => {}), SESSION_TTL_MS);

  console.log(
    `[DockerService] Session ${sessionId} created for student ${studentId} (image: ${resolvedImage})`
  );
  return sessionId;
}

// ─── Run a command in the container and return stdout ───────────────────────
export async function execCommand(sessionId, command) {
  const result = await execCommandWithStatus(sessionId, command);
  return result.output;
}

export async function execCommandWithStatus(sessionId, command) {
  const session = sessions.get(sessionId);
  if (!session) throw new Error("Session not found");
  const marker = `__UNICORE_CWD_${uuidv4()}__`;
  const wrapped = `${command}\n__uc_status=$?; printf '\\n%s%s\\n' '${marker}' "$PWD"; exit "$__uc_status"`;
  const result = await execQuiet(
    session.container,
    ["timeout", "--signal=TERM", "--kill-after=1s", "10s", "bash", "-lc", wrapped],
    session.cwd,
    "student",
  );
  const timedOut = result.exitCode === 124 || result.exitCode === 137;
  const match = result.stdout.match(new RegExp(`(?:^|\\n)${marker}([^\\r\\n]+)\\r?\\n?$`));
  if (match) {
    session.cwd = match[1];
    result.stdout = result.stdout.slice(0, match.index).replace(/\n$/, "");
  }
  return {
    ...result,
    timedOut,
    output: `${result.stdout}${result.stderr}`,
    cwd: session.cwd,
  };
}

export function getSessionMetadata(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  return {
    studentId: session.studentId,
    examId: session.examId,
  };
}

// ─── List files in student home ──────────────────────────────────────────────
export async function listFiles(sessionId, path = "/home/student") {
  return execCommand(sessionId, `ls -la ${path} 2>&1`);
}

// ─── Run validation commands and return pass/fail ────────────────────────────
export async function validateTasks(sessionId, validationCommands) {
  const results = [];

  for (const task of validationCommands) {
    try {
      const commandResult = await execCommandWithStatus(sessionId, task.command);
      const output   = commandResult.output.trim();
      const expected = (task.expectedOutput || "").trim();
      const passed   = !commandResult.timedOut && (expected === "" || output.includes(expected));
      results.push({
        command:  task.command,
        output,
        expected,
        passed,
        timedOut: commandResult.timedOut,
        points: passed ? task.points : 0,
      });
    } catch (err) {
      results.push({ command: task.command, output: err.message, passed: false, points: 0 });
    }
  }

  const totalEarned   = results.reduce((s, r) => s + r.points, 0);
  const totalPossible = validationCommands.reduce((s, t) => s + t.points, 0);

  return { results, totalEarned, totalPossible };
}

// ─── Stop and remove a container ────────────────────────────────────────────
export async function stopSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return;

  sessions.delete(sessionId);
  try {
    await session.container.stop({ t: 5 });
    await session.container.remove();
    console.log(`[DockerService] Session ${sessionId} stopped and removed.`);
  } catch (err) {
    console.warn(`[DockerService] Cleanup warning for ${sessionId}:`, err.message);
  }
}

// ─── Stop all sessions for a student (e.g. on exam submit) ──────────────────
export async function stopStudentSessions(studentId) {
  for (const [sessionId, session] of sessions.entries()) {
    if (session.studentId === String(studentId)) {
      await stopSession(sessionId);
    }
  }
}

export async function stopExamSessions(studentId, examId) {
  for (const [sessionId, session] of sessions.entries()) {
    if (
      session.studentId === String(studentId) &&
      session.examId === String(examId)
    ) {
      await stopSession(sessionId);
    }
  }
}

// ─── List active sessions (admin/monitoring) ─────────────────────────────────
export function getActiveSessions() {
  const now = Date.now();
  return [...sessions.entries()].map(([id, s]) => ({
    sessionId:  id,
    studentId:  s.studentId,
    examId:     s.examId,
    ageMinutes: Math.floor((now - s.createdAt) / 60_000),
  }));
}

// ─── Internal: run a command and collect stdout+stderr ───────────────────────
async function execQuiet(container, cmd, workingDir = "/", user = "root") {
  const exec = await container.exec({
    Cmd:          cmd,
    AttachStdout: true,
    AttachStderr: true,
    WorkingDir:   workingDir,
    User:         user,
  });

  const stream = await exec.start({ hijack: true, stdin: false });

  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data",  chunk => chunks.push(chunk));
    stream.on("error", reject);
    stream.on("end",   () => {
      // Docker multiplexes stdout/stderr with an 8-byte header per frame
      let i = 0;
      let stdout = "";
      let stderr = "";
      const buf  = Buffer.concat(chunks);
      while (i < buf.length) {
        if (i + 8 > buf.length) break;
        const size = buf.readUInt32BE(i + 4);
        const chunk = buf.slice(i + 8, i + 8 + size).toString("utf8");
        if (buf[i] === 2) stderr += chunk;
        else stdout += chunk;
        i += 8 + size;
      }
      exec.inspect().then((state) => resolve({
        stdout,
        stderr,
        exitCode: state.ExitCode ?? 0,
      }), reject);
    });
  });
}
