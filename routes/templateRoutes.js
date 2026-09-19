import express from "express";
import { getTemplates } from "../controller/DesignController.js";

const router = express.Router();

router.get("/", getTemplates);

export default router;
