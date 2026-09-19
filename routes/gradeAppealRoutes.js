import express from "express";
import { protect }        from "../middleware/AuthMiddleware.js";
import { protectTeacher } from "../middleware/ProtectTeacher.js";
import {
  submitAppeal,
  listAppealsForTeacher,
  resolveAppeal,
  myAppeals,
} from "../controller/AppealController.js";

const router = express.Router();

// Student routes
router.post("/",    protect, submitAppeal);
router.get("/mine", protect, myAppeals);

// Teacher routes
router.get("/teacher",    protectTeacher, listAppealsForTeacher);
router.put("/:id/resolve", protectTeacher, resolveAppeal);

export default router;
