import express from "express";
import { protectTeacher } from "../middleware/ProtectTeacher.js";
import {
  listQuestions,
  createQuestion,
  getQuestion,
  updateQuestion,
  archiveQuestion,
  duplicateQuestion,
  toggleFavorite,
  bulkImport,
  exportQuestions,
} from "../controller/QuestionBankController.js";

const router = express.Router();
router.use(protectTeacher);

router.get("/",              listQuestions);
router.post("/",             createQuestion);
router.get("/export",        exportQuestions);
router.post("/bulk-import",  bulkImport);
router.get("/:id",           getQuestion);
router.put("/:id",           updateQuestion);
router.delete("/:id",        archiveQuestion);
router.post("/:id/duplicate", duplicateQuestion);
router.post("/:id/favorite",  toggleFavorite);

export default router;
