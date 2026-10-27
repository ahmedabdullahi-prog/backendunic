import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { authorize } from "../middleware/Rbac.js";

import {
  getDashboard,
  getAnalytics,

  // Users
  listUsers,
  getUser,
  updateUser,
  updateUserRole,
  updateUserPermissionOverrides,
  updateUserStatus,
  updateUserUniversityVerification,
  bulkUpdateUsers,
  getUserAuditLogs,
  deleteUser,

  // Registry
  listRegistry,
  getRegistry,
  createRegistry,
  updateRegistry,
  deleteRegistry,
  bulkUpdateRegistry,
  importRegistry,
  exportRegistry,
  resetRegistryPassword,
  unlinkRegistry,
  getRegistryStats,

  // University students
  listUniversityStudents,
  createUniversityStudent,
  updateUniversityStudent,
  deleteUniversityStudent,
  bulkUpdateUniversityStudents,

  // Seat Reservations
  listReservations,
  getReservation,
  getSeatReservationStats,
  cancelReservation,
  forceCompleteReservation,
  markNoShow,
  bulkUpdateSeatReservations,

  // QR check-in
  lookupReservationByQr,
  lookupReservationById,
  adminCheckin,
  adminCheckout,
  getQrStats,

  // Seats
  listSeats,
  createSeat,
  updateSeat,
  deleteSeat,
  updateSeatStatus,
  bulkUpdateSeats,
  bulkGenerateSeats,
  getSeatTimeline,

  // Books
  listBooks,
  createBook,
  updateBook,
  deleteBook,

  // Book reservations
  listBookReservations,
  updateBookReservationStatus,

  // Audit
  listAuditLogs,
  createUser,
} from "../controller/adminController.js";

import roleRoutes from "./Role.js";
import analyticsRoutes from "./Analyticsroutes.js";
import adminBorrowRouter from "./Borrow.js";
import { uploadBookFiles } from "../middleware/uploadBookCover.js";
import { getAdminSearchDetail, searchAdminData } from "../controller/adminSearchController.js";
import { listAdminGroups, synchronizeAdminGroups } from "../controller/GroupController.js";

const adminRoutes = express.Router();

adminRoutes.use(protect);

const isAdmin = authorize("admin");
const isAdminOrLibrarian = authorize("admin", "librarian");
const isAdminOrAuthority = authorize("admin", "authority");
const canAccessDashboard = authorize("admin", "librarian");

// ── Dashboard / Analytics ───────────────────────────────────────────────────
adminRoutes.get("/dashboard", canAccessDashboard, getDashboard);
adminRoutes.get("/search", isAdmin, searchAdminData);
adminRoutes.get("/search/:type/:id", isAdmin, getAdminSearchDetail);
adminRoutes.get("/analytics", isAdminOrLibrarian, getAnalytics);
adminRoutes.use("/analytics", isAdminOrLibrarian, analyticsRoutes);
adminRoutes.get("/groups", isAdmin, listAdminGroups);
adminRoutes.post("/groups/sync", isAdmin, synchronizeAdminGroups);

// ── Borrow management ───────────────────────────────────────────────────────
adminRoutes.use("/borrows", isAdminOrLibrarian, adminBorrowRouter);

// ── Roles (mounted sub-adminRoutes — already protected above) ───────────────────
adminRoutes.use("/roles", isAdmin, roleRoutes);

// ── Users ────────────────────────────────────────────────────────────────────
adminRoutes.get("/users", isAdmin, listUsers);
adminRoutes.post("/users", isAdmin, createUser);
adminRoutes.post("/users/bulk", isAdmin, bulkUpdateUsers);
adminRoutes.get("/users/:id", isAdmin, getUser);
adminRoutes.put("/users/:id", isAdmin, updateUser);
adminRoutes.put("/users/:id/role", isAdmin, updateUserRole);
adminRoutes.patch("/users/:id/permissions", isAdmin, updateUserPermissionOverrides);
adminRoutes.patch("/users/:id/status", isAdmin, updateUserStatus);
adminRoutes.patch("/users/:id/university-verification", isAdmin, updateUserUniversityVerification);
adminRoutes.get("/users/:id/audit-logs", isAdmin, getUserAuditLogs);
adminRoutes.delete("/users/:id", isAdmin, deleteUser);

// ── University Registry ──────────────────────────────────────────────────────
adminRoutes.get("/registry/stats", isAdminOrAuthority, getRegistryStats);
adminRoutes.get("/registry", isAdminOrAuthority, listRegistry);
adminRoutes.post("/registry", isAdmin, createRegistry);
adminRoutes.post("/registry/import", isAdmin, importRegistry);
adminRoutes.get("/registry/export", isAdmin, exportRegistry);
adminRoutes.post("/registry/bulk", isAdminOrAuthority, bulkUpdateRegistry);
adminRoutes.get("/registry/:id", isAdminOrAuthority, getRegistry);
adminRoutes.put("/registry/:id", isAdminOrAuthority, updateRegistry);
adminRoutes.delete("/registry/:id", isAdmin, deleteRegistry);
adminRoutes.post("/registry/:id/reset-password", isAdmin, resetRegistryPassword);
adminRoutes.post("/registry/:id/unlink", isAdmin, unlinkRegistry);

// ── University Students ─────────────────────────────────────────────────────
adminRoutes.get("/university-students", isAdmin, listUniversityStudents);
adminRoutes.post("/university-students", isAdmin, createUniversityStudent);
adminRoutes.put("/university-students/:id", isAdmin, updateUniversityStudent);
adminRoutes.delete("/university-students/:id", isAdmin, deleteUniversityStudent);
adminRoutes.post("/university-students/bulk", isAdmin, bulkUpdateUniversityStudents);

// ── Seat Reservations ───────────────────────────────────────────────────────
adminRoutes.get("/seat-reservations/stats", isAdminOrLibrarian, getSeatReservationStats);
adminRoutes.get("/seat-reservations", isAdminOrLibrarian, listReservations);
adminRoutes.get("/seat-reservations/:id", isAdminOrLibrarian, getReservation);
adminRoutes.patch("/seat-reservations/:id/cancel", isAdminOrLibrarian, cancelReservation);
adminRoutes.patch("/seat-reservations/:id/force-complete", isAdminOrLibrarian, forceCompleteReservation);
adminRoutes.patch("/seat-reservations/:id/no-show", isAdminOrLibrarian, markNoShow);
adminRoutes.post("/seat-reservations/bulk", isAdminOrLibrarian, bulkUpdateSeatReservations);

// ── QR Check-in (static paths BEFORE /:id) ───────────────────────────────────
adminRoutes.get("/reservations/qr-stats", isAdminOrLibrarian, getQrStats);
adminRoutes.get("/reservations/lookup/qr/:qrCode", isAdminOrLibrarian, lookupReservationByQr);
adminRoutes.get("/reservations/lookup/id/:reservationId", isAdminOrLibrarian, lookupReservationById);
adminRoutes.post("/reservations/checkin/:reservationId", isAdminOrLibrarian, adminCheckin);
adminRoutes.post("/reservations/checkout/:reservationId", isAdminOrLibrarian, adminCheckout);

// ── Reservations (legacy alias kept for compatibility) ──────────────────────
adminRoutes.get("/reservations", isAdminOrLibrarian, listReservations);
adminRoutes.get("/reservations/:id", isAdminOrLibrarian, getReservation);
adminRoutes.patch("/reservations/:id/cancel", isAdminOrLibrarian, cancelReservation);

// ── Seats ────────────────────────────────────────────────────────────────────
adminRoutes.get("/seats", isAdminOrLibrarian, listSeats);
adminRoutes.post("/seats", isAdminOrLibrarian, createSeat);
adminRoutes.post("/seats/bulk-generate", isAdminOrLibrarian, bulkGenerateSeats);
adminRoutes.post("/seats/bulk", isAdminOrLibrarian, bulkUpdateSeats);
adminRoutes.get("/seats/:id/timeline", isAdminOrLibrarian, getSeatTimeline);
adminRoutes.put("/seats/:id", isAdminOrLibrarian, updateSeat);
adminRoutes.delete("/seats/:id", isAdminOrLibrarian, deleteSeat);
adminRoutes.patch("/seats/:id/status", isAdminOrLibrarian, updateSeatStatus);

// ── Books ────────────────────────────────────────────────────────────────────
adminRoutes.get("/books", isAdminOrLibrarian, listBooks);
adminRoutes.post("/books", isAdminOrLibrarian, uploadBookFiles, createBook);
adminRoutes.put("/books/:id", isAdminOrLibrarian, uploadBookFiles, updateBook);
adminRoutes.delete("/books/:id", isAdminOrLibrarian, deleteBook);

// ── Book Reservations ───────────────────────────────────────────────────────
adminRoutes.get("/book-reservations", isAdminOrLibrarian, listBookReservations);
adminRoutes.patch("/book-reservations/:id", isAdminOrLibrarian, updateBookReservationStatus);

// ── Audit ────────────────────────────────────────────────────────────────────
adminRoutes.get("/audit-logs", isAdmin, listAuditLogs);

export default adminRoutes;