import express from "express";
import {
  updatePage,
  deletePage,
  duplicatePage
} from "../controller/DesignController.js";

const router = express.Router();

router.put("/:pageId", updatePage);
router.delete("/:pageId", deletePage);
router.post("/:pageId/duplicate", duplicatePage);

export default router;
