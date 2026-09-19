import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import {
  listRoadmaps,
  getRoadmap,
  createRoadmap,
  updateRoadmap,
  deleteRoadmap,
  toggleRoadmapLike,
  toggleTopicComplete,
} from "../controller/RoadmapController.js";

const roadmapRoutes = express.Router();
roadmapRoutes.use(protect);

roadmapRoutes.get("/", listRoadmaps);
roadmapRoutes.post("/", createRoadmap);
roadmapRoutes.get("/:id", getRoadmap);
roadmapRoutes.put("/:id", updateRoadmap);
roadmapRoutes.delete("/:id", deleteRoadmap);
roadmapRoutes.post("/:id/like", toggleRoadmapLike);
roadmapRoutes.post("/:id/topics/:topicId/toggle", toggleTopicComplete);

export default roadmapRoutes;