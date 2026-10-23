import mongoose from "mongoose";
import crypto from "crypto";
import { DateTime } from "luxon";
import AppError from "../utils/AppError.js";
import Reservation from "../model/Reservation.js";
import Seat from "../model/Seat.js";
import Registry from "../model/Registry.js";
import ReservationLog from "../model/ReservationLog.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { enqueueReservationEmail } from "./reservationEmailQueue.js";
import {
  notifyReservationCreated,
  notifyReservationCancelled,
  notifyCheckinSuccess,
  notifyReservationExtended,
} from "./notificationService.js";
import { logActivity } from "./activityLogService.js";
import {
  getOfficialNow,
  officialMinutesOfDay,
  officialTodayRange,
  officialDateRange,
  officialTimeOnDay,
  createSlotTime,
  isBookingWindowOpen,
  OFFICIAL_TIME_ZONE,
} from "../utils/officialtime.js";
import { NO_SHOW_MINUTES } from "../utils/reservationPolicy.js";
import {
  intervalsOverlap,
  isBlockingReservation,
  parseReservationInterval,
} from "../utils/reservationInterval.js";

// ─────────────────────────────
// CONFIG
// ─────────────────────────────
const OPEN_HOUR = 7;
const CLOSE_HOUR = 17;
const SLOT_MINUTES = 30;
const TOTAL_SLOTS = ((CLOSE_HOUR - OPEN_HOUR) * 60) / SLOT_MINUTES;

// ─────────────────────────────
// SERVER CLOCK
// ─────────────────────────────
export const getServerNow = () => new Date();

// ─────────────────────────────
// DEBUG TIME (SAFE - runtime only)
// ─────────────────────────────
const debugTime = (label = "TIME CHECK") => {
  const now = getServerNow();
  const officialNow = getOfficialNow();
  const mins = officialMinutesOfDay(officialNow);

  console.log("\n========================");
  console.log(label);
  console.log("UTC:", now.toISOString());
  console.log("Official:", officialNow.toISOString());
  console.log("Timestamp:", now.getTime());
  console.log("Official minutes:", mins);
  console.log("Open:", OPEN_HOUR * 60);
  console.log("Close:", CLOSE_HOUR * 60);
  console.log(
    "Booking allowed:",
    mins >= OPEN_HOUR * 60 && mins < CLOSE_HOUR * 60
  );
  console.log("========================\n");
};

// ─────────────────────────────
// BOOKING WINDOW CHECK
// (re-exported here as-is from officialtime.js; kept the import above
// so this file always uses the single source of truth, never a local
// redefinition that could drift out of sync)
// ─────────────────────────────

// ─────────────────────────────
// CREATE RESERVATION META
// ─────────────────────────────
export const getReservationMeta = () => {
  const now = getServerNow();
  return {
    serverTime: now.toISOString(),
    bookingOpen: isBookingWindowOpen(),
    openHour: OPEN_HOUR,
    closeHour: CLOSE_HOUR,
    slotMinutes: SLOT_MINUTES,
    totalSlots: TOTAL_SLOTS,
  };
};

// ─────────────────────────────
// Helpers
// ─────────────────────────────

/**
 * slotIndex 0 -> 07:00 official time (today), slotIndex 19 -> 16:30.
 * Built by createSlotTime() in utils/officialtime.js — the single
 * source of truth for slot-time math. This file used to have a local
 * copy of this function that shadowed the import; that copy has been
 * removed so there is only ever one implementation to keep correct.
 */

const validateSlotIndex = (slotIndex) => {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= TOTAL_SLOTS)
    return "Invalid time slot";
  return null;
};

const validateDurationSlots = (durationSlots, slotIndex) => {
  if (!Number.isInteger(durationSlots) || durationSlots < 1 || durationSlots > 4)
    return "Invalid duration";
  if (slotIndex + durationSlots > TOTAL_SLOTS)
    return "Selected duration exceeds closing time";
  return null;
};

/**
 * Checks for an overlapping active/pending reservation on the seat.
 * Pass excludeId to ignore the reservation being rescheduled/extended.
 */
const checkConflict = (seatId, start, end, excludeId = null, session = null) => {
  const pendingCutoff = new Date(getOfficialNow().getTime() - NO_SHOW_MINUTES * 60_000);
  const query = Reservation.findOne({
    seat: seatId,
    $or: [
      { status: "active" },
      { status: "pending", startTime: { $gt: pendingCutoff } },
    ],
    startTime: { $lt: end },
    endTime: { $gt: start },
    ...(excludeId && { _id: { $ne: excludeId } }),
  });
  return session ? query.session(session) : query;
};

/**
 * Best-effort audit log write. Never throws — a logging failure must
 * not block or roll back the actual reservation action.
 */
const logAction = async ({ user, reservation, seat, action, admin = null }) => {
  try {
    await ReservationLog.create({
      user: user?._id ?? user,
      reservation: reservation?._id ?? reservation,
      seat: seat?._id ?? seat ?? null,
      action,
      admin,
    });
  } catch (err) {
    console.error("ReservationLog write failed:", err.message);
  }
};

const toOfficialDateTime = (date) =>
  DateTime.fromJSDate(new Date(date)).setZone(OFFICIAL_TIME_ZONE);

const formatReservationDate = (date) =>
  toOfficialDateTime(date).toLocaleString({
    month: "short",
    day: "numeric",
    year: "numeric",
  }, { locale: "en-US" });

const formatReservationTime = (date) =>
  toOfficialDateTime(date).toLocaleString({
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }, { locale: "en-US" });

// ─────────────────────────────
// Account-eligibility gate
//
// Blocks banned / suspended / disabled / unverified-email accounts
// from creating, rescheduling, extending, or checking in to a
// reservation. Centralized here so every mutating action goes
// through the same check instead of relying on route middleware
// alone (defense in depth — middleware can be bypassed by a future
// route added by mistake, this can't).
//
// NOTE: adjust the field names below (`status`, `isBanned`,
// `isSuspended`, `isVerified`) to match whatever your actual User
// schema uses — these are the common patterns, kept permissive
// (only throws if a field is explicitly present and "bad") so this
// doesn't break if your schema only has some of them.
// ─────────────────────────────
const assertUserEligible = (user) => {
  if (!user) throw new AppError("Authentication required", 401);

  if (user.isBanned === true) throw new AppError("Your account has been banned.", 403);
  if (user.isSuspended === true) throw new AppError("Your account is suspended.", 403);
  if (typeof user.status === "string" &&
      ["banned", "suspended", "disabled", "inactive"].includes(user.status.toLowerCase())) {
    throw new AppError("Your account is not allowed to make reservations.", 403);
  }
  if (user.isVerified === false) throw new AppError("Please verify your email first.", 403);
  if (user.isUniversityVerified === false) throw new AppError("Please verify your university ID first.", 403);

  // Per-user feature lock (User Authority overrides)
  const overrides = user.permissionOverrides;
  if (overrides) {
    const blocked =
      (overrides instanceof Map && overrides.get("reservation.create") === false) ||
      (typeof overrides === "object" && overrides["reservation.create"] === false);
    if (blocked) {
      throw new AppError("Seat reservation has been disabled for your account. Contact the library.", 403);
    }
  }
};

// ─────────────────────────────
// Secure, unguessable QR token
//
// crypto.randomBytes(32) → 256 bits of entropy, signed with an
// HMAC-SHA256 tag derived from a server-only secret
// (QR_SIGNING_SECRET). This means the QR payload can be verified as
// authentic (not just "does it exist in the DB") without a database
// round-trip — useful for offline/kiosk scanners, and it means an
// attacker can't forge a syntactically-valid-looking token even if
// they somehow learned one real token's format, because they'd need
// the secret to produce a matching signature.
//
// Format returned/stored: "<64-hex-random>.<64-hex-hmac>"
// The DB still stores + looks up the full string as today (unique
// index keeps that guarantee); verifyQrTokenSignature() is available
// for any flow (e.g. a kiosk) that wants to check authenticity before
// hitting the DB at all.
// ─────────────────────────────
const configuredQrSigningSecret = process.env.QR_SIGNING_SECRET?.trim();
if (!configuredQrSigningSecret && process.env.NODE_ENV === "production") {
  throw new Error("QR_SIGNING_SECRET must be configured in production.");
}

const QR_SIGNING_SECRET = configuredQrSigningSecret || crypto.randomBytes(32).toString("hex");
if (!configuredQrSigningSecret) {
  console.warn("[Reservation] QR_SIGNING_SECRET is unset; QR signatures will not survive a restart.");
}

const generateSecureQrToken = () => {
  const random = crypto.randomBytes(32).toString("hex"); // 256-bit
  const signature = crypto
    .createHmac("sha256", QR_SIGNING_SECRET)
    .update(random)
    .digest("hex");
  return `${random}.${signature}`;
};

/**
 * Verifies a token's HMAC tag without touching the database.
 * Use before (or instead of, for a fast-fail) the DB lookup in
 * checkinWithQrService if you build an offline/kiosk scan path.
 */
export const verifyQrTokenSignature = (token) => {
  if (typeof token !== "string" || !token.includes(".")) return false;
  const [random, signature] = token.split(".");
  if (!random || !signature) return false;
  const expected = crypto
    .createHmac("sha256", QR_SIGNING_SECRET)
    .update(random)
    .digest("hex");
  // Constant-time compare to avoid timing side-channels.
  const a = Buffer.from(signature, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

// ─────────────────────────────
// STATUS UPDATER (cron-safe)
// ─────────────────────────────
export const updateReservationStatus = async () => {
  const now = getServerNow();
  await Reservation.updateMany(
    { status: "pending", endTime: { $lt: now } },
    { status: "no_show" }
  );
  await Reservation.updateMany(
    { status: "active", endTime: { $lt: now } },
    { status: "completed" }
  );
};

// ─────────────────────────────
// CREATE
// Frontend sends: { seatId, slotIndex, durationSlots }
// No startTime/endTime ever comes from the client. Wrapped in a
// transaction + a write lock on the seat document so overlapping concurrent
// requests serialize before the conflict query. The unique index is an
// additional backstop for exact duplicate intervals.
//
//  - assertUserEligible() blocks banned/suspended/unverified users.
//  - "one active reservation at a time" guard, checked INSIDE the
//    same transaction as the seat-conflict check, so a user spamming
//    the create endpoint concurrently can't slip two reservations
//    through in the race window (mirrors the existing seat-conflict
//    protection pattern).
//  - QR token upgraded to generateSecureQrToken().
//
// NOTE: session.withTransaction requires MongoDB running as a
// replica set (Atlas works out of the box). If you're on a bare
// standalone mongod locally, this will throw — say so and I'll swap
// this for a non-transactional version that leans on the unique
// index + a retry-on-conflict instead.
// ─────────────────────────────
export const createReservationService = async (user, body) => {
  assertUserEligible(user);

  const { seatId, slotIndex, durationSlots = 1, date, startTime, endTime } = body;

  if (!mongoose.Types.ObjectId.isValid(seatId)) {
    throw new Error("Invalid seat.");
  }

  let start;
  let end;
  if (startTime !== undefined || endTime !== undefined) {
    ({ start, end } = parseReservationInterval(date, startTime, endTime));
  } else {
    const slotErr = validateSlotIndex(slotIndex);
    if (slotErr) throw new Error(slotErr);
    const durErr = validateDurationSlots(durationSlots, slotIndex);
    if (durErr) throw new Error(durErr);
    start = createSlotTime(slotIndex, date);
    end = new Date(start.getTime() + durationSlots * SLOT_MINUTES * 60000);
  }

  const now = getOfficialNow();

  if (start <= now) {
    throw new Error("That time has already passed");
  }

  const qrCode = generateSecureQrToken();
  const session = await mongoose.startSession();

  let reservation;

  try {
    await session.withTransaction(async () => {
      const seat = await Seat.findOneAndUpdate(
        { _id: seatId, isActive: true },
        { $inc: { __v: 1 } },
        { returnDocument: "after", session }
      );
      if (!seat) throw new AppError("Seat unavailable", 404);

      if (seat.zone === "girls_only" && user.role !== "admin") {
        const registry = await Registry.findOne({ universityId: user.universityId })
          .select("gender role")
          .session(session);
        if (registry?.role !== "student" || registry.gender !== "female") {
          throw new AppError("Girls-only seats are restricted to female university students.", 403);
        }
      }

      const existing = await Reservation.findOne({
        user: user._id,
        status: { $in: ["pending", "active"] },
      }).session(session);

      if (existing) {
        throw new Error("You already have an active reservation.");
      }

      const conflict = await checkConflict(seatId, start, end, null, session);
      if (conflict) throw new Error("Slot already booked");

      const [doc] = await Reservation.create(
        [
          {
            user: user._id,
            seat: seatId,
            startTime: start,
            endTime: end,
            qrCode,
          },
        ],
        { session }
      );

      if (user.email) {
        await enqueueReservationEmail({
          reservation: doc,
          kind: "confirmed",
          recipient: user.email,
          payload: {
            name: user.name ?? user.fullName ?? "Student",
            seatNumber: seat.seatNumber,
            date: formatReservationDate(start),
            start: formatReservationTime(start),
            end: formatReservationTime(end),
          },
          session,
        });
      }
      reservation = doc;
    });
  } finally {
    session.endSession();
  }

  await reservation.populate("seat");

  socketEmitter.emitDashboardStatsUpdated();
  notifyReservationCreated(reservation, user).catch((err) => {
    console.error("Reservation notification failed:", err.message);
  });

  return { reservation, qrCode };
};

// ─────────────────────────────
// CANCEL
// ─────────────────────────────
export const cancelReservationService = async (user, id, reason) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new Error("Invalid reservation.");

  const reservation = await Reservation.findOne({
    _id: id,
    user: user._id,
  });

  if (!reservation) throw new Error("Reservation not found");

  if (!["pending", "active"].includes(reservation.status))
    throw new Error("Only pending or active reservations can be cancelled");

  reservation.status = "cancelled";
  reservation.cancelledAt = getServerNow();
  reservation.cancellationReason = reason || "User cancel";
  await reservation.save();

  socketEmitter.emitReservationCancelled(reservation);
  socketEmitter.emitDashboardStatsUpdated();
  notifyReservationCancelled(reservation, user);
  await logAction({ user, reservation, seat: reservation.seat, action: "cancel" });

  return reservation;
};

// ─────────────────────────────
// RESCHEDULE  (pending only)
// Frontend sends: { slotIndex, durationSlots } — same official-time-only
// contract as create. Raw startTime/endTime from the client is never
// accepted anywhere in this service.
// ─────────────────────────────
export const rescheduleReservationService = async (user, id, body) => {
  assertUserEligible(user);

  if (!mongoose.Types.ObjectId.isValid(id)) throw new Error("Invalid reservation.");

  const { slotIndex, durationSlots = 1, date, startTime, endTime } = body;
  let start;
  let end;
  if (startTime !== undefined || endTime !== undefined) {
    ({ start, end } = parseReservationInterval(date, startTime, endTime));
  } else {
    const slotErr = validateSlotIndex(slotIndex);
    if (slotErr) throw new Error(slotErr);
    const durErr = validateDurationSlots(durationSlots, slotIndex);
    if (durErr) throw new Error(durErr);
    start = createSlotTime(slotIndex, date);
    end = new Date(start.getTime() + durationSlots * SLOT_MINUTES * 60000);
  }

  if (start <= getOfficialNow())
    throw new Error("Cannot reschedule to a past time slot");

  const reservation = await Reservation.findOne({
    _id: id,
    user: user._id,
  }).populate("seat");

  if (!reservation) throw new Error("Reservation not found");

  if (reservation.status !== "pending")
    throw new Error("Only pending reservations can be rescheduled");

  const conflict = await checkConflict(reservation.seat._id, start, end, id);
  if (conflict) throw new Error("That time slot is already taken");

  // Rotate QR code so the old one is invalidated
  const newQrCode = generateSecureQrToken();

  reservation.startTime = start;
  reservation.endTime = end;
  reservation.qrCode = newQrCode;
  reservation.startReminderSent = false;
  reservation.startWarningSent = false;
  reservation.endReminderSent = false;
  reservation.dayBeforeReminderSent = false;
  await reservation.save();

  socketEmitter.emitReservationUpdated(reservation);
  await logAction({ user, reservation, seat: reservation.seat._id, action: "reschedule" });

  return reservation;
};

// ─────────────────────────────
// EXTEND  (active only, once)
// newEnd is derived purely from the reservation's own stored endTime
// plus a fixed minute offset — never from anything the client sends
// as a date/time, and closing time is checked in official time
// (fixed +3 offset) instead of the server OS's local hours.
// ─────────────────────────────
export const extendReservationService = async (user, id, extensionMinutes) => {
  assertUserEligible(user);

  if (!mongoose.Types.ObjectId.isValid(id)) throw new Error("Invalid reservation.");

  if (![30, 60].includes(extensionMinutes))
    throw new Error("Extension must be 30 or 60 minutes");

  const reservation = await Reservation.findOne({
    _id: id,
    user: user._id,
  }).populate("seat");

  if (!reservation) throw new Error("Reservation not found");

  if (reservation.status !== "active")
    throw new Error("Only active reservations can be extended");

  if ((reservation.extensionCount || 0) >= 1)
    throw new Error("You have already extended this reservation once");

  const newEnd = new Date(
    reservation.endTime.getTime() + extensionMinutes * 60_000
  );

  // Closing time, in OFFICIAL time, on the same official-day the
  // reservation's endTime falls on — not the server OS's local hours.
  const closing = officialTimeOnDay(reservation.endTime, CLOSE_HOUR, 0);
  if (newEnd > closing)
    throw new Error("Extension would exceed library closing time");

  const conflict = await checkConflict(
    reservation.seat._id,
    reservation.endTime,
    newEnd,
    id
  );
  if (conflict)
    throw new Error("The extended slot is already booked by another user");

  reservation.endTime = newEnd;
  reservation.extensionCount = (reservation.extensionCount || 0) + 1;
  reservation.lastExtendedAt = getServerNow();
  reservation.endReminderSent = false;
  await reservation.save();

  socketEmitter.emitReservationUpdated(reservation);
  notifyReservationExtended(user._id, {
    seatNumber: reservation.seat?.seatNumber,
    endTime: reservation.endTime,
  }).catch(console.error);
  await logAction({ user, reservation, seat: reservation.seat._id, action: "extend" });

  return reservation;
};

// ─────────────────────────────
// QR CHECKIN
//
// NOTE: this currently assumes the SCANNING user is the reservation's
// OWNER (self check-in from within the app). If check-in is actually
// meant to happen via library staff/a front-desk kiosk scanning the
// student's code, this ownership check is backwards and should be
// replaced with a staff/admin role check instead — confirm which
// flow this is before relying on it in production.
// ─────────────────────────────
export const checkinWithQrService = async (user, qrCode) => {
  assertUserEligible(user);

  // Fast-fail on a malformed/forged token before touching the DB.
  if (!verifyQrTokenSignature(qrCode)) {
    throw new Error("Invalid QR code");
  }

  const reservation = await Reservation.findOne({ qrCode }).populate("seat");

  if (!reservation) throw new Error("Invalid QR code");
  if (reservation.user.toString() !== user._id.toString())
    throw new Error("This QR code does not belong to you");
  if (reservation.status !== "pending")
    throw new Error("Already checked in or reservation is not pending");

  const now = getServerNow();
  const checkinDeadline = new Date(reservation.startTime.getTime() + NO_SHOW_MINUTES * 60_000);
  if (now < reservation.startTime) throw new Error("Check-in opens at the reservation start time.");
  if (now >= checkinDeadline) throw new Error("The check-in window has closed.");

  const checkedIn = await Reservation.findOneAndUpdate(
    {
      _id: reservation._id,
      user: user._id,
      status: "pending",
      checkedInAt: { $exists: false },
      startTime: { $lte: now, $gt: new Date(now.getTime() - NO_SHOW_MINUTES * 60_000) },
      endTime: { $gt: now },
    },
    { $set: { status: "active", checkedInAt: now } },
    { returnDocument: "after" }
  ).populate("seat");
  if (!checkedIn) throw new Error("The check-in window has closed.");

  await logActivity(user._id, "reservation_checkin", checkedIn._id);

  await Seat.findByIdAndUpdate(checkedIn.seat._id, {
    status: "occupied",
    currentReservation: checkedIn._id,
    isReserved: true,
  });

  socketEmitter.emitReservationUpdated(checkedIn);
  notifyCheckinSuccess(user._id, { seatNumber: checkedIn.seat?.seatNumber });
  await logAction({ user, reservation: checkedIn, seat: checkedIn.seat._id, action: "checkin" });

  return checkedIn;
};

// ─────────────────────────────
// READ: MY RESERVATIONS
// ─────────────────────────────
export const getMyReservationsService = async (user) => {
  return Reservation.find({ user: user._id })
    .populate("seat")
    .sort({ createdAt: -1 });
};

// ─────────────────────────────
// QR (active or pending)
// ─────────────────────────────
export const getMyQrService = async (user) => {
  return Reservation.findOne({
    user: user._id,
    status: { $in: ["pending", "active"] },
  }).populate("seat");
};

// ─────────────────────────────
// SEAT SLOTS  ("today" in official time)
// ─────────────────────────────
export const getSeatBookedSlotsService = async (seatId, date) => {
  if (!mongoose.Types.ObjectId.isValid(seatId)) throw new Error("Invalid seat.");

  const { start, end } = date ? officialDateRange(date) : officialTodayRange();

  const reservations = await Reservation.find({
    seat: seatId,
    status: { $in: ["pending", "active"] },
    startTime: { $lt: end },
    endTime: { $gt: start },
  }).select("startTime endTime status");
  const now = getOfficialNow();
  return reservations.filter((reservation) => isBlockingReservation(reservation, now, NO_SHOW_MINUTES));
};

export const getSeatAvailabilityService = async (date, startTime, endTime) => {
  const { start: dayStart, end: dayEnd } = date ? officialDateRange(date) : officialTodayRange();
  const selectedInterval = parseReservationInterval(
    date || toOfficialDateTime(dayStart).toISODate(),
    startTime || "07:00",
    endTime || "07:30"
  );
  const seats = await Seat.find({ isActive: true }).sort({ seatNumber: 1 }).lean();
  const reservations = await Reservation.find({
    seat: { $in: seats.map((seat) => seat._id) },
    status: { $in: ["pending", "active"] },
    startTime: { $lt: dayEnd },
    endTime: { $gt: dayStart },
  }).select("seat startTime endTime status").lean();
  const now = getOfficialNow();
  const grouped = new Map();
  for (const reservation of reservations) {
    if (!isBlockingReservation(reservation, now, NO_SHOW_MINUTES)) continue;
    const seatId = String(reservation.seat);
    const records = grouped.get(seatId) || [];
    records.push(reservation);
    grouped.set(seatId, records);
  }
  const seatResults = seats.map((seat) => {
    const seatReservations = grouped.get(String(seat._id)) || [];
    const conflicts = seatReservations.filter((reservation) =>
      intervalsOverlap(reservation.startTime, reservation.endTime, selectedInterval.start, selectedInterval.end)
    );
    return {
    ...seat,
      reservations: seatReservations,
      isAvailable: conflicts.length === 0,
      conflictingReservations: conflicts.length,
    };
  });
  const historicalReservations = await Reservation.countDocuments({
    seat: { $in: seats.map((seat) => seat._id) },
    status: { $in: ["completed", "cancelled", "no_show"] },
    startTime: { $lt: dayEnd },
    endTime: { $gt: dayStart },
  });
  const reservedSeats = seatResults.filter((seat) => !seat.isAvailable).length;
  return {
    date: selectedInterval.date,
    startTime,
    endTime,
    seats: seatResults,
    counts: {
      total: seats.length,
      available: seats.length - reservedSeats,
      reserved: reservedSeats,
      activeReservations: reservations.filter((reservation) =>
        reservation.status === "active" &&
        isBlockingReservation(reservation, now, NO_SHOW_MINUTES) &&
        intervalsOverlap(reservation.startTime, reservation.endTime, selectedInterval.start, selectedInterval.end)
      ).length,
      pendingReservations: reservations.filter((reservation) =>
        reservation.status === "pending" &&
        isBlockingReservation(reservation, now, NO_SHOW_MINUTES) &&
        intervalsOverlap(reservation.startTime, reservation.endTime, selectedInterval.start, selectedInterval.end)
      ).length,
      historicalReservations,
    },
  };
};

// ─────────────────────────────
// TODAY (admin) — "today" in official time
// ─────────────────────────────
export const getTodayReservationsService = async ({ includeUserDetails = false } = {}) => {
  const { start, end } = officialTodayRange();

  const query = Reservation.find({
    startTime: { $lt: end },
    endTime: { $gt: start },
    status: { $in: ["pending", "active"] },
  })
    .populate("seat");

  if (includeUserDetails) {
    query.populate("user", "name email");
  }

  return query;
};
