import { catchAsync } from "../utils/catchAsync.js";
import {
  createReservationService,
  cancelReservationService,
  rescheduleReservationService,
  extendReservationService,
  checkinWithQrService,
  getMyReservationsService,
  getMyQrService,
  getSeatBookedSlotsService,
  getTodayReservationsService,
  getReservationMeta as getReservationMetaService,
  getSeatAvailabilityService,
} from "../services/reservation.service.js";

// ─────────────────────────────
// CREATE
// Frontend sends: { seatId, slotIndex, durationSlots }
// Frontend expects: res.data → { qrCode, reservation }
// ReservationModal.jsx: const { qrCode, reservation } = res;
// ─────────────────────────────
export const createReservation = catchAsync(async (req, res) => {
  const { reservation, qrCode } = await createReservationService(
    req.user,
    req.body
  );
  res.status(201).json({ qrCode, reservation });
});

// ─────────────────────────────
// CANCEL
// Frontend: axios.patch(`/api/reservation/${id}/cancel`)
// ─────────────────────────────
export const cancelReservation = catchAsync(async (req, res) => {
  const result = await cancelReservationService(
    req.user,
    req.params.id,
    req.body?.reason
  );
  res.json({ success: true, message: "Cancelled", reservation: result });
});

// ─────────────────────────────
// RESCHEDULE
// Frontend: axios.patch(`/api/reservation/${id}/reschedule`, { slotIndex, durationSlots })
// NOTE: this used to accept startTime/endTime directly from the
// client — that was a time-manipulation hole. It now uses the same
// slotIndex contract as create.
// ─────────────────────────────
export const rescheduleReservation = catchAsync(async (req, res) => {
  const result = await rescheduleReservationService(
    req.user,
    req.params.id,
    req.body
  );
  res.json({ success: true, message: "Rescheduled", reservation: result });
});

// ─────────────────────────────
// EXTEND
// Frontend: axios.patch(`/api/reservation/${id}/extend`, { extensionMinutes })
// ─────────────────────────────
export const extendReservation = catchAsync(async (req, res) => {
  const result = await extendReservationService(
    req.user,
    req.params.id,
    req.body.extensionMinutes
  );
  res.json({ success: true, message: "Extended", reservation: result });
});

// ─────────────────────────────
// QR CHECKIN
// Frontend: axios.post(`/api/reservation/checkin/${qrCode}`)
// ─────────────────────────────
export const checkinWithQr = catchAsync(async (req, res) => {
  const result = await checkinWithQrService(req.user, req.params.qrCode);
  res.json({ success: true, message: "Checked in", reservation: result });
});

// ─────────────────────────────
// MY RESERVATIONS
// Frontend: getMyReservations() → res.data (array)
// ─────────────────────────────
export const getMyReservation = catchAsync(async (req, res) => {
  const result = await getMyReservationsService(req.user);
  res.json(result);
});

// ─────────────────────────────
// MY QR
// ─────────────────────────────
export const getMyQr = catchAsync(async (req, res) => {
  const result = await getMyQrService(req.user);
  res.json({ success: true, reservation: result });
});

// ─────────────────────────────
// SEAT SLOTS
// Frontend: axios.get(`/api/reservation/seat/${seatId}/slots`) → res.data (array)
// ─────────────────────────────
export const getSeatBookedSlots = catchAsync(async (req, res) => {
  const result = await getSeatBookedSlotsService(req.params.seatId, req.query.date);
  res.json(result);
});

export const getSeatAvailability = catchAsync(async (req, res) => {
  res.json(await getSeatAvailabilityService(req.query.date, req.query.startTime, req.query.endTime));
});

// ─────────────────────────────
// TODAY (admin)
// ─────────────────────────────
export const getTodayReservations = catchAsync(async (req, res) => {
  const result = await getTodayReservationsService({
    includeUserDetails: req.userPermissions.includes("reservation.view.all"),
  });
  res.json(result);
});

// ─────────────────────────────
// SERVER TIME / BOOKING WINDOW META
// ─────────────────────────────
export const getReservationMeta = catchAsync(async (req, res) => {
  res.json(getReservationMetaService());
});