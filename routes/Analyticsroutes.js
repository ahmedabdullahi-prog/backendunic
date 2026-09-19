/**
 * analyticsRoutes.js
 * Mount at:  app.use("/api/v1/admin/analytics", analyticsRoutes);
 */

import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { authorize } from "../middleware/authorize.js";
import {
  getAnalytics,
  // getOverview,
  // getReservations,
  // getStudents,
  // getBooks,
  // getBorrowing,
  // getLibraryUsage,
} from "../services/adminService.js";

const analyticsRoutes = express.Router();

analyticsRoutes.use(protect, authorize("admin"));

analyticsRoutes.get("/", getAnalytics);      // legacy root
// analyticsRoutes.get("/overview", getOverview);
// analyticsRoutes.get("/reservations", getReservations);   // ?period=7d|30d|12m
// analyticsRoutes.get("/students", getStudents);
// analyticsRoutes.get("/books", getBooks);
// analyticsRoutes.get("/borrowing", getBorrowing);
// analyticsRoutes.get("/library-usage", getLibraryUsage);

export default analyticsRoutes;