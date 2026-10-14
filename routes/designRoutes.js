import express from "express";
import {
  createDesign,
  getDesigns,
  getDesignById,
  updateDesign,
  deleteDesign,
  addPage
} from "../controller/DesignController.js";
import { protect } from "../middleware/AuthMiddleware.js";

const router = express.Router();

router.use(protect);
router.post("/", createDesign);
router.get("/", getDesigns);
router.get("/:id", getDesignById);
router.put("/:id", updateDesign);
router.delete("/:id", deleteDesign);
router.post("/:id/pages", addPage);

export default router;
