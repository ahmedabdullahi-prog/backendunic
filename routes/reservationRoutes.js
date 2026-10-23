import express from "express";
import {
  createReservation,
  cancelReservation,
  rescheduleReservation,
  getMyReservation,
  getSeatBookedSlots,
  getTodayReservations,
  getMyQr,
  checkinWithQr,
  extendReservation,
  getReservationMeta,
  getSeatAvailability,
} from "../controller/ReservationController.js";

import { protect } from "../middleware/AuthMiddleware.js";
import { requireUniversityVerification } from "../middleware/requireUniversityVerification.js";
import { requirePermission } from "../middleware/Rbac.js";

const router = express.Router();

// Public meta — server time + booking window (no auth required)
router.get("/meta", getReservationMeta);
router.get(
  "/availability",
  protect,
  requirePermission("reservation.create", "reservation.view", "reservation.view.all"),
  getSeatAvailability
);

// ───────────── STUDENT ─────────────

// Frontend calls: POST /api/reservation/createReserve
router.post(
  "/createReserve",
  protect,
  requireUniversityVerification,
  requirePermission("reservation.create"),
  createReservation
);

// Frontend calls: GET /api/reservation/myReservations
router.get(
  "/myReservations",
  protect,
  requireUniversityVerification,
  requirePermission("reservation.view"),
  getMyReservation
);

// Frontend calls: GET /api/reservation/my-qr
router.get(
  "/my-qr",
  protect,
  requireUniversityVerification,
  requirePermission("qr.view"),
  getMyQr
);

// Frontend calls: PATCH /api/reservation/:id/cancel
router.patch(
  "/:id/cancel",
  protect,
  requireUniversityVerification,
  requirePermission("reservation.cancel"),
  cancelReservation
);

// Frontend calls: PATCH /api/reservation/:id/extend
router.patch(
  "/:id/extend",
  protect,
  requireUniversityVerification,
  requirePermission("reservation.extend"),
  extendReservation
);

// Frontend calls: PATCH /api/reservation/:id/reschedule
router.patch(
  "/:id/reschedule",
  protect,
  requireUniversityVerification,
  requirePermission("reservation.reschedule"), // reuse or create RESERVATION_RESCHEDULE_OWN
  rescheduleReservation
);

// ───────────── CHECKIN ─────────────

// Frontend calls: POST /api/reservation/checkin/:qrCode
router.post(
  "/checkin/:qrCode",
  protect,
  requireUniversityVerification,
  requirePermission("checkin.self"),
  checkinWithQr
);

// ───────────── SEAT INFO ─────────────

// Frontend calls: GET /api/reservation/seat/:seatId/slots
router.get(
  "/seat/:seatId/slots",
  protect,
  requireUniversityVerification,
  requirePermission("reservation.create", "reservation.manage"),
  getSeatBookedSlots
);

// ───────────── ADMIN ─────────────

// Frontend calls: GET /api/reservation/today
router.get(
  "/today",
  protect,
  requireUniversityVerification,
  requirePermission("reservation.view", "reservation.view.all"),
  getTodayReservations
);

export default router;