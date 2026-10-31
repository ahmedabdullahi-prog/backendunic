import express from "express";
import { getTemplates } from "../controller/DesignController.js";
import { protectStudentExam } from "../middleware/StudentExamSessionMiddleware.js";

const router = express.Router();

router.use(protectStudentExam);
router.get("/", getTemplates);

export default router;
