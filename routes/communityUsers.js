import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { getCommunityUser, getUserPostsByUser, getUserProfileStats } from "../controller/PostController.js";

const CommunityRoutes = express.Router();
CommunityRoutes.use(protect);
CommunityRoutes.get("/:id", getCommunityUser);
CommunityRoutes.get("/:id/posts", getUserPostsByUser);   // ADD THIS
CommunityRoutes.get("/:id/stats", getUserProfileStats);  // ADD THIS


export default CommunityRoutes;
