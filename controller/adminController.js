import { catchAsync } from "../utils/catchAsync.js";
import { sendSuccess, sendPaginated } from "../utils/apiResponse.js";
import * as adminService from "../services/adminService.js";
import * as registryService from "../services/registry.service.js";
import { verifyStudentIdentityQr } from "../services/studentIdentityQrService.js";
import { librarianService } from "../services/librarianService.js";

// ─── Dashboard / Analytics ───────────────────────────────────────────────────
export const getDashboard = catchAsync(async (req, res) => {
  const dashboard = await adminService.getDashboard();
  res.set("Cache-Control", "private, no-cache");
  sendSuccess(res, dashboard);
});

export const getAnalytics = catchAsync(async (req, res) => {
  const analytics = await adminService.getAnalytics(req.query);
  sendSuccess(res, { analytics });
});

// ─── Users ────────────────────────────────────────────────────────────────────
export const listUsers = catchAsync(async (req, res) => {
  const result = await adminService.listUsers(req.query);
  sendPaginated(res, { data: result.data, pagination: result.pagination, extra: { stats: result.stats } });
});

export const getUser = catchAsync(async (req, res) => {
  const result = await adminService.getUserById(req.params.id);
  sendSuccess(res, result);
});

export const createUser = catchAsync(async (req, res) => {
  const user = await adminService.createUser(req.body, req.user._id);
  sendSuccess(res, { user, message: "User created successfully" }, 201);
});

export const updateUser = catchAsync(async (req, res) => {
  const user = await adminService.updateUser(req.params.id, req.body, req.user._id);
  sendSuccess(res, { user, message: "User updated successfully" });
});

// Admin cannot change their own role or status — guarded in the service layer.
export const updateUserRole = catchAsync(async (req, res) => {
  const user = await adminService.updateUserRole(req.params.id, req.body.role, req.user._id);
  sendSuccess(res, { user, message: "Role updated successfully" });
});

export const setUserLibrarianStatus = catchAsync(async (req, res) => {
  const user = await adminService.setUserLibrarianStatus(
    req.params.id,
    req.body.enabled,
    req.user._id
  );
  sendSuccess(res, { user, message: req.body.enabled ? "Librarian access granted" : "Librarian access revoked" });
});

export const updateUserPermissionOverrides = catchAsync(async (req, res) => {
  const user = await adminService.updateUserPermissionOverrides(
    req.params.id,
    req.body.overrides || req.body,
    req.user._id
  );
  sendSuccess(res, { user, message: "User feature permissions updated" });
});

export const updateUserStatus = catchAsync(async (req, res) => {
  const user = await adminService.updateUserStatus(req.params.id, req.body.status, req.user._id, req.body.reason);
  sendSuccess(res, { user, message: "User status updated successfully" });
});

export const updateUserUniversityVerification = catchAsync(async (req, res) => {
  const user = await adminService.updateUserUniversityVerification(req.params.id, req.body.universityVerified, req.user._id);
  sendSuccess(res, { user, message: "University verification updated" });
});

export const bulkUpdateUsers = catchAsync(async (req, res) => {
  const result = await adminService.bulkUpdateUsers(req.body, req.user._id);
  sendSuccess(res, { result, message: "Bulk action completed successfully" });
});

export const getUserAuditLogs = catchAsync(async (req, res) => {
  const logs = await adminService.getUserAuditLogs(req.params.id);
  sendSuccess(res, { logs });
});

export const deleteUser = catchAsync(async (req, res) => {
  await adminService.deleteUser(req.params.id, req.user._id);
  sendSuccess(res, { message: "User deleted successfully" });
});

// ─── Independent librarian accounts ────────────────────────────────────────
export const listLibrarians = catchAsync(async (req, res) => {
  const result = await librarianService.list(req.query);
  sendPaginated(res, result);
});

export const createLibrarian = catchAsync(async (req, res) => {
  const librarian = await librarianService.create(req.body, req.user._id);
  sendSuccess(res, { librarian, message: "Librarian account created successfully." }, 201);
});

export const updateLibrarian = catchAsync(async (req, res) => {
  const librarian = await librarianService.update(req.params.id, req.body, req.user._id);
  sendSuccess(res, { librarian, message: "Librarian account updated successfully." });
});

export const updateLibrarianStatus = catchAsync(async (req, res) => {
  const librarian = await librarianService.setStatus(req.params.id, req.body.status, req.user._id);
  sendSuccess(res, { librarian, message: "Librarian status updated successfully." });
});

export const resetLibrarianPassword = catchAsync(async (req, res) => {
  const librarian = await librarianService.resetPassword(
    req.params.id,
    req.body.password,
    req.user._id
  );
  sendSuccess(res, { librarian, message: "Librarian password reset successfully." });
});

export const searchLibraryStudents = catchAsync(async (req, res) => {
  const result = await librarianService.searchStudents(req.query);
  sendPaginated(res, result);
});

// ─── University students ─────────────────────────────────────────────────────
export const listUniversityStudents = catchAsync(async (req, res) => {
  const result = await adminService.listUniversityStudents(req.query);
  sendPaginated(res, { data: result.data, pagination: result.pagination, extra: { stats: result.stats } });
});

export const createUniversityStudent = catchAsync(async (req, res) => {
  const student = await adminService.createUniversityStudent(req.body);
  sendSuccess(res, { student, message: "Student record created" }, 201);
});

export const updateUniversityStudent = catchAsync(async (req, res) => {
  const student = await adminService.updateUniversityStudent(req.params.id, req.body);
  sendSuccess(res, { student, message: "Student record updated" });
});

export const deleteUniversityStudent = catchAsync(async (req, res) => {
  await adminService.deleteUniversityStudent(req.params.id);
  sendSuccess(res, { message: "Student record deleted" });
});

export const bulkUpdateUniversityStudents = catchAsync(async (req, res) => {
  const result = await adminService.bulkUpdateUniversityStudents(req.body);
  sendSuccess(res, { result, message: "Bulk action completed successfully" });
});

// ─── Reservations (seats) ────────────────────────────────────────────────────
export const listReservations = catchAsync(async (req, res) => {
  const result = await adminService.listReservations(req.query);
  sendPaginated(res, { data: result.data, pagination: result.pagination, extra: { stats: result.stats } });
});

export const getReservation = catchAsync(async (req, res) => {
  const reservation = await adminService.getReservationById(req.params.id);
  sendSuccess(res, { reservation });
});

export const cancelReservation = catchAsync(async (req, res) => {
  const reservation = await adminService.cancelReservation(req.params.id, req.body.reason);
  sendSuccess(res, { reservation, message: "Reservation cancelled successfully" });
});

export const forceCompleteReservation = catchAsync(async (req, res) => {
  const reservation = await adminService.adminCheckoutReservation(req.params.id);
  sendSuccess(res, { reservation, message: "Reservation marked completed" });
});

export const markNoShow = catchAsync(async (req, res) => {
  const reservation = await adminService.markNoShow(req.params.id);
  sendSuccess(res, { reservation, message: "Reservation marked as no-show" });
});

export const bulkUpdateSeatReservations = catchAsync(async (req, res) => {
  sendSuccess(res, { message: "Not yet implemented — extend adminService.bulkUpdateSeatReservations" });
});

// ─── QR check-in ──────────────────────────────────────────────────────────────
export const lookupReservationByQr = catchAsync(async (req, res) => {
  const result = await adminService.lookupReservationByQr(req.params.qrCode, req.user._id);
  sendSuccess(res, result);
});

export const lookupReservationById = catchAsync(async (req, res) => {
  const result = await adminService.lookupReservationById(req.params.reservationId);
  sendSuccess(res, result);
});

export const adminCheckin = catchAsync(async (req, res) => {
  const reservation = await adminService.adminCheckinReservation(req.params.reservationId, req.user._id);
  sendSuccess(res, { reservation, message: "Checked in successfully" });
});

export const adminCheckout = catchAsync(async (req, res) => {
  const reservation = await adminService.adminCheckoutReservation(req.params.reservationId, req.user._id);
  sendSuccess(res, { reservation, message: "Checked out successfully" });
});

export const getQrStats = catchAsync(async (req, res) => {
  const stats = await adminService.getQrStats();
  // Flat stats at top level so both res.data.stats and res.data.checkInsToday work
  sendSuccess(res, { ...stats, stats });
});

export const verifyLibraryStudentQr = catchAsync(async (req, res) => {
  const student = await verifyStudentIdentityQr(req.body?.token, req.user._id);
  res.json({ success: true, data: { student } });
});

export const getSeatReservationStats = catchAsync(async (req, res) => {
  const stats = await adminService.getSeatReservationStats();
  sendSuccess(res, stats);
});

// ─── Seats ────────────────────────────────────────────────────────────────────
export const listSeats = catchAsync(async (req, res) => {
  const result = await adminService.listSeats(req.query);
  sendPaginated(res, { data: result.data, pagination: result.pagination, extra: { stats: result.stats } });
});

export const getSeat = catchAsync(async (req, res) => {
  const seat = await adminService.getSeatById(req.params.id);
  sendSuccess(res, { seat });
});

export const createSeat = catchAsync(async (req, res) => {
  const seat = await adminService.createSeat(req.body, req.user);
  sendSuccess(res, { seat, message: "Seat created successfully" }, 201);
});

export const updateSeat = catchAsync(async (req, res) => {
  const seat = await adminService.updateSeat(req.params.id, req.body, req.user);
  sendSuccess(res, { seat, message: "Seat updated successfully" });
});

export const deleteSeat = catchAsync(async (req, res) => {
  await adminService.deleteSeat(req.params.id, req.user);
  sendSuccess(res, { message: "Seat deleted successfully" });
});

export const updateSeatStatus = catchAsync(async (req, res) => {
  const seat = await adminService.updateSeatStatus(req.params.id, req.body.status, req.user);
  sendSuccess(res, { seat, message: "Seat status updated" });
});

export const bulkUpdateSeats = catchAsync(async (req, res) => {
  const result = await adminService.bulkUpdateSeats(req.body);
  sendSuccess(res, { result, message: "Bulk action completed successfully" });
});

export const bulkGenerateSeats = catchAsync(async (req, res) => {
  const seats = await adminService.bulkGenerateSeats(req.body);
  sendSuccess(res, { seats, message: `${seats.length} seats generated` }, 201);
});

export const getSeatTimeline = catchAsync(async (req, res) => {
  const timeline = await adminService.getSeatTimeline(req.params.id, req.query.date);
  sendSuccess(res, { timeline });
});

// ─── Books ────────────────────────────────────────────────────────────────────
export const listBooks = catchAsync(async (req, res) => {
  const result = await adminService.listBooks(req.query, req.user);
  sendPaginated(res, {
    data: result.data,
    pagination: result.pagination,
    extra: { stats: result.stats },
  });
});

export const createBook = catchAsync(async (req, res) => {
  const book = await adminService.createBook(req.body, req.files, req.user);
  sendSuccess(res, { book, message: "Book created successfully" }, 201);
});

export const updateBook = catchAsync(async (req, res) => {
  const book = await adminService.updateBook(req.params.id, req.body, req.files, req.user);
  sendSuccess(res, { book, message: "Book updated successfully" });
});

export const deleteBook = catchAsync(async (req, res) => {
  const result = await adminService.deleteBook(req.params.id, req.user);
  sendSuccess(res, { message: result.archived ? "Book archived because it has borrowing history." : "Book deleted successfully." });
});

export const getBookBorrowHistory = catchAsync(async (req, res) => {
  const history = await adminService.getBookBorrowHistory(req.params.id, req.user);
  sendSuccess(res, { history });
});

// ─── Book reservations ────────────────────────────────────────────────────────
export const listBookReservations = catchAsync(async (req, res) => {
  const result = await adminService.listBookReservations(req.query);
  sendPaginated(res, { data: result.data, pagination: result.pagination });
});

export const updateBookReservationStatus = catchAsync(async (req, res) => {
  const reservation = await adminService.updateBookReservationStatus(req.params.id, req.body.status);
  sendSuccess(res, { reservation, message: "Reservation status updated" });
});

// ─── Audit logs ───────────────────────────────────────────────────────────────
export const listAuditLogs = catchAsync(async (req, res) => {
  const result = await adminService.listAuditLogs(req.query);
  sendPaginated(res, { data: result.data, pagination: result.pagination });
});

// ─── University Registry (unchanged from your original — kept as-is) ─────────
export const listRegistry = catchAsync(async (req, res) => {
  const result = await registryService.listRegistry(req.query);
  sendPaginated(res, { data: result.data, pagination: result.pagination, extra: { stats: result.stats } });
});

export const createRegistry = catchAsync(async (req, res) => {
  const registry = await registryService.createRegistry(req.body);
  sendSuccess(res, { registry, message: "Registry record created successfully" }, 201);
});

export const getRegistry = catchAsync(async (req, res) => {
  const registry = await registryService.getRegistryById(req.params.id);
  sendSuccess(res, { registry });
});

export const updateRegistry = catchAsync(async (req, res) => {
  const registry = await registryService.updateRegistry(req.params.id, req.body);
  sendSuccess(res, { registry, message: "Registry updated successfully" });
});

export const deleteRegistry = catchAsync(async (req, res) => {
  await registryService.deleteRegistry(req.params.id);
  sendSuccess(res, { message: "Registry record deleted successfully" });
});

export const bulkUpdateRegistry = catchAsync(async (req, res) => {
  const result = await registryService.bulkUpdateRegistry({
    ids: req.body.ids,
    action: req.body.action,
    value: req.body.value,
  });
  sendSuccess(res, { result, message: "Bulk action completed successfully" });
});

export const importRegistry = catchAsync(async (req, res) => {
  const result = await registryService.importRegistry(req.file);
  sendSuccess(res, { result, message: "Registry imported successfully" });
});

export const exportRegistry = catchAsync(async (req, res) => {
  const file = await registryService.exportRegistry(req.query);
  sendSuccess(res, { file });
});

export const resetRegistryPassword = catchAsync(async (req, res) => {
  const registry = await registryService.resetRegistryPassword(req.params.id, req.body.password);
  sendSuccess(res, { registry, message: "Registry password reset successfully" });
});

export const unlinkRegistry = catchAsync(async (req, res) => {
  const registry = await registryService.unlinkRegistry(req.params.id);
  sendSuccess(res, { registry, message: "Registry account unlinked successfully" });
});

export const getRegistryStats = catchAsync(async (req, res) => {
  const stats = await registryService.getRegistryStats();
  sendSuccess(res, { stats });
});