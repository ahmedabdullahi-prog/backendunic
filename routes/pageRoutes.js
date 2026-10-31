import express from "express";
import {
  updatePage,
  deletePage,
  duplicatePage
} from "../controller/DesignController.js";
import { protectStudentExam } from "../middleware/StudentExamSessionMiddleware.js";

const router = express.Router();

router.use(protectStudentExam);
router.put("/:pageId", updatePage);
router.delete("/:pageId", deletePage);
router.post("/:pageId/duplicate", duplicatePage);

export default router;
