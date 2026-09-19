import express from "express";
import {
  getAllSeats,
  createSeat,
  updateSeat,
  deleteSeat,
  } from "../controller/SeatController.js";

import { protect } from "../middleware/AuthMiddleware.js";
import { requirePermission } from "../middleware/Rbac.js";

const seatRoutes = express.Router();

/* ─────────────────────────────────────────────
   PUBLIC / STUDENT ACCESS (READ ONLY)
───────────────────────────────────────────── */

// Optional: you can remove protect if seats are fully public
seatRoutes.get("/", protect, getAllSeats);

// seatRoutes.get("/:id", protect, getSeatById);

/* ─────────────────────────────────────────────
   ADMIN / LIBRARIAN ONLY (WRITE OPERATIONS)
───────────────────────────────────────────── */

// seatRoutes.post(
//   "/",
//   protect,
//   requirePermission("seat.create"),
//   createSeat
// );

// seatRoutes.put(
//   "/:id",
//   protect,
//   requirePermission("seat.update"),
//   updateSeat
// );

// seatRoutes.delete(
//   "/:id",
//   protect,
//   requirePermission("seat.delete"),
//   deleteSeat
// );

/* ─────────────────────────────────────────────
   BULK OPERATIONS (HIGH RISK)
───────────────────────────────────────────── */

// seatRoutes.post(
//   "/bulk",
//   protect,
//   requirePermission("seat.bulk.manage"),
//   bulkUpdateSeats
// );

// seatRoutes.post(
//   "/bulk-generate",
//   protect,
//   requirePermission("seat.bulk.generate"),
//   bulkGenerateSeats
// );

export default seatRoutes;