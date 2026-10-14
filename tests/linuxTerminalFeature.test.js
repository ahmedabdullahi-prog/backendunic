import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import {
  isLinuxTerminalEnabled,
  requireLinuxTerminalEnabled,
  validateLinuxTerminalQuestions,
} from "../utils/linuxTerminal.js";

vi.mock("../middleware/AuthMiddleware.js", () => ({
  protect: (_req, _res, next) => next(),
}));
vi.mock("../middleware/ProtectTeacher.js", () => ({
  protectTeacher: (_req, _res, next) => next(),
}));
vi.mock("../middleware/Rbac.js", () => ({
  requirePermission: () => (_req, _res, next) => next(),
}));
vi.mock("../controller/LabController.js", () => ({
  executeCode: (_req, res) => res.status(200).json({ output: "real-code-runner-path" }),
  startTerminal: vi.fn((_req, res) => res.status(200).json({ sessionId: "sandbox-session" })),
  runTerminalCommand: (_req, res) => res.sendStatus(200),
  stopTerminal: (_req, res) => res.sendStatus(200),
  validateLabTasks: (_req, res) => res.sendStatus(200),
  listActiveSessions: (_req, res) => res.sendStatus(200),
}));

import labRoutes from "../routes/labRoutes.js";
import { startTerminal } from "../controller/LabController.js";

const previousFlag = process.env.ENABLE_LINUX_TERMINAL;
afterEach(() => {
  if (previousFlag === undefined) delete process.env.ENABLE_LINUX_TERMINAL;
  else process.env.ENABLE_LINUX_TERMINAL = previousFlag;
});

describe("Linux Terminal feature flag", () => {
  it("defaults to disabled and rejects new Linux exam activities", () => {
    delete process.env.ENABLE_LINUX_TERMINAL;
    expect(isLinuxTerminalEnabled()).toBe(false);
    expect(() => validateLinuxTerminalQuestions([{ type: "os_linux" }]))
      .toThrow("Linux Terminal activities are temporarily unavailable.");
    expect(() => validateLinuxTerminalQuestions([{ type: "lab" }])).not.toThrow();
    expect(() => validateLinuxTerminalQuestions("invalid payload")).not.toThrow();
  });

  it("returns 503 for terminal routes while leaving Code Runner enabled", async () => {
    delete process.env.ENABLE_LINUX_TERMINAL;
    const app = express();
    app.use("/api/labs", labRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address();
    try {
      for (const endpoint of ["start", "exec", "stop", "validate"]) {
        const terminal = await fetch(`http://127.0.0.1:${port}/api/labs/terminal/${endpoint}`, {
          method: "POST",
        });
        expect(terminal.status).toBe(503);
        expect(await terminal.json()).toMatchObject({ code: "LINUX_TERMINAL_UNAVAILABLE" });
      }
      expect(startTerminal).not.toHaveBeenCalled();

      const code = await fetch(`http://127.0.0.1:${port}/api/labs/code/run`, { method: "POST" });
      expect(code.status).toBe(200);
      expect(await code.json()).toEqual({ output: "real-code-runner-path" });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("allows terminal routes only when explicitly enabled", () => {
    expect(isLinuxTerminalEnabled({ ENABLE_LINUX_TERMINAL: "true" })).toBe(true);
    expect(isLinuxTerminalEnabled({})).toBe(false);
    const next = vi.fn();
    const req = {};
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    process.env.ENABLE_LINUX_TERMINAL = "true";
    requireLinuxTerminalEnabled(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(() => validateLinuxTerminalQuestions([{ type: "os_linux" }])).not.toThrow();
  });
});
