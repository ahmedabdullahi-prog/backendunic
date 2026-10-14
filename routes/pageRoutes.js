import express from "express";
import {
  updatePage,
  deletePage,
  duplicatePage
} from "../controller/DesignController.js";
import { protect } from "../middleware/AuthMiddleware.js";

const router = express.Router();

router.use(protect);
router.put("/:pageId", updatePage);
router.delete("/:pageId", deletePage);
router.post("/:pageId/duplicate", duplicatePage);

export default router;
