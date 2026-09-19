// backend/routes/LabRouter.js
import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { protectTeacher } from "../middleware/ProtectTeacher.js";
import { requirePermission } from "../middleware/Rbac.js";
import {
  executeCode,
  startTerminal,
  runTerminalCommand,
  stopTerminal,
  validateLabTasks,
  listActiveSessions,
} from "../controller/LabController.js";

const labRoutes = express.Router();

// Code execution (non-terminal) — any authenticated user WITH lab.access
// (students and teachers by default; guests are not granted this).
labRoutes.post("/code/run", protect, requirePermission("lab.access"), executeCode);

// Terminal (Docker) lifecycle — same gate, since this is the same "practice
// or take an exam" capability, just via a shell instead of a Run button.
labRoutes.post("/terminal/start",    protect, requirePermission("lab.access"), startTerminal);
labRoutes.post("/terminal/exec",     protect, requirePermission("lab.access"), runTerminalCommand);
labRoutes.post("/terminal/stop",     protect, requirePermission("lab.access"), stopTerminal);
labRoutes.post("/terminal/validate", protect, requirePermission("lab.access"), validateLabTasks);   // called on submit

// Admin / teacher monitoring — requires lab.manage, not just "is a teacher",
// so this can be revoked per-role from the admin UI without touching code.
labRoutes.get("/sessions", protect, protectTeacher, requirePermission("lab.manage"), listActiveSessions);

export default labRoutes;