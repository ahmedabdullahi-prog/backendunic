import crypto from "crypto";
import express from "express";
import Docker from "dockerode";
import dotenv from "dotenv";

import {
  MAX_CODE_CHARS,
  SANDBOX_IMAGE,
  SUPPORTED_LANGUAGES,
  runCode,
  validateCodeRequest,
} from "./services/CodeRunnerService.js";

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || "127.0.0.1";
const secret = process.env.EXECUTION_SERVER_SECRET;
const docker = new Docker({ socketPath: process.env.DOCKER_SOCKET_PATH || "/var/run/docker.sock" });

app.use(express.json({ limit: `${Math.ceil(MAX_CODE_CHARS / 1024) + 16}kb` }));

function constantTimeEqual(a, b) {
  const left = Buffer.from(a || "");
  const right = Buffer.from(b || "");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function authenticate(req, res, next) {
  if (!secret || secret.length < 32) {
    console.error("[ExecutionServer] EXECUTION_SERVER_SECRET must be at least 32 characters.");
    return res.status(503).json({ success: false, message: "Execution server is not configured." });
  }

  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!constantTimeEqual(token, secret)) {
    return res.status(401).json({ success: false, message: "Unauthorized." });
  }
  next();
}

async function dockerHealth() {
  try {
    await docker.ping();
    await docker.getImage(SANDBOX_IMAGE).inspect();
    return { docker: "available", sandboxImage: "available" };
  } catch (err) {
    const message = err.statusCode === 404 ? "missing" : "unavailable";
    return {
      docker: err.statusCode === 404 ? "available" : "unavailable",
      sandboxImage: message,
    };
  }
}

app.get("/health", async (_req, res) => {
  const health = await dockerHealth();
  const ready = health.docker === "available" && health.sandboxImage === "available";
  res.status(ready ? 200 : 503).json({
    success: ready,
    service: "execution-bridge",
    ...health,
    supportedLanguages: SUPPORTED_LANGUAGES,
  });
});

app.post("/execute", authenticate, async (req, res) => {
  const { language, code, stdin = "" } = req.body || {};
  const validation = validateCodeRequest(language, code);
  if (!validation.ok) {
    return res.status(validation.statusCode).json({ ok: false, message: validation.message });
  }
  if (stdin && typeof stdin !== "string") {
    return res.status(400).json({ ok: false, message: "stdin must be a string." });
  }

  try {
    const result = await runCode(language, code, stdin, { docker, image: SANDBOX_IMAGE });
    res.status(200).json(result);
  } catch (err) {
    console.error("[ExecutionServer] Execution failed:", err.message);
    res.status(200).json({
      ok: false,
      output: "Execution failed inside the sandbox.",
      exitCode: -1,
      executionTime: 0,
    });
  }
});

app.listen(port, host, () => {
  console.log(`[ExecutionServer] Listening on http://${host}:${port}`);
});
