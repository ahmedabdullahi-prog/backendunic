import express from "express";
import { protectTeacher } from "../middleware/ProtectTeacher.js";
import { listRubrics, createRubric, updateRubric, deleteRubric } from "../controller/RubricController.js";

const router = express.Router();
router.use(protectTeacher);

router.get("/",       listRubrics);
router.post("/",      createRubric);
router.put("/:id",    updateRubric);
router.delete("/:id", deleteRubric);

export default router;
