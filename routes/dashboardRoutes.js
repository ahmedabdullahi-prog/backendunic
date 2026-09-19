import express from "express";
import { protect } from "../middleware/AuthMiddleware.js"; // adjust to your actual auth middleware path/name
import {
  getDashboardStats,
  getRecommendedBooks,
  getRecentActivity,
  getRecentlyViewedBooks,
  logBookView,
} from "../controller/dashboardcontroller.js";

const dashboardRoutes = express.Router();

dashboardRoutes.use(protect);

dashboardRoutes.get("/stats", getDashboardStats);
dashboardRoutes.get("/recommended-books", getRecommendedBooks);
dashboardRoutes.get("/recent-activity", getRecentActivity);
dashboardRoutes.get("/recently-viewed", getRecentlyViewedBooks);
dashboardRoutes.post("/log-view", logBookView);

export default dashboardRoutes;