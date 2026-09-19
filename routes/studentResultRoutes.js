import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { getMyResults, getMySubmissionResult } from "../controller/StudentResultController.js";

const router = express.Router();
router.use(protect);

router.get("/",                    getMyResults);
router.get("/:submissionId",       getMySubmissionResult);

export default router;
