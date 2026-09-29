import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { createUsebLaunchToken, verifyUsebLaunch } from "../controller/usebController.js";

const router = express.Router();

// Public endpoint called by USEB application to verify token and activate session
router.post("/launch", verifyUsebLaunch);

// Protected endpoint called by UniCore student web app to request a launch token
router.post("/create-launch-token", protect, createUsebLaunchToken);

export default router;
