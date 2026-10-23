import Seat from "../model/Seat.js";
import Reservation from "../model/Reservation.js";
import { getOfficialNow, officialTodayRange, officialDateRange } from "../utils/officialtime.js";
import { NO_SHOW_MINUTES } from "../utils/reservationPolicy.js";

// ─────────────────────────────────────────────
// PUBLIC SEAT MAP LOGIC
// ─────────────────────────────────────────────
export const fetchSeatMap = async () => {
  const seats = await Seat.find({ isActive: true }).sort({ seatNumber: 1 });

  const now = getOfficialNow();
  const { end: todayEnd } = officialTodayRange();

  const seatIds = seats.map((s) => s._id);

  const reservations = await Reservation.find({
    seat: { $in: seatIds },
    status: { $in: ["pending", "active"] },
    endTime: { $gt: now },
    startTime: { $lte: todayEnd },
  }).select("seat startTime endTime status");

  const grouped = {};

  for (const r of reservations) {
    const key = r.seat.toString();
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(r);
  }

  return seats.map((seat) => {
    const upcoming = grouped[seat._id.toString()] || [];
    const sorted = [...upcoming].sort(
      (a, b) => new Date(a.startTime) - new Date(b.startTime)
    );

    const activeNow = sorted.find((r) =>
      r.status === "active" && new Date(r.startTime) <= now && new Date(r.endTime) > now
    );

    const nextBooking = sorted.find((r) => new Date(r.startTime) > now);

    let displayStatus = "available";
    let statusLabel = null;
    let availableAfter = null;

    if (activeNow) {
      displayStatus = "reserved";
      statusLabel = new Date(activeNow.endTime).toISOString();
    } else if (nextBooking) {
      displayStatus = "reserved";
      statusLabel = new Date(nextBooking.endTime).toISOString();
      availableAfter = new Date(nextBooking.endTime).toISOString();
    }

    return {
      ...seat.toObject(),
      displayStatus,
      statusLabel,
      availableAfter,
      hasUpcomingBooking: sorted.length > 0,
      upcomingSlots: sorted,
      isReserved: Boolean(activeNow),
    };
  });
};

// ─────────────────────────────────────────────
// ADMIN: GET SEATS WITH ANALYTICS
// ─────────────────────────────────────────────
export const fetchAdminSeats = async (query) => {
  const {
    page = 1,
    limit = 40,
    search = "",
    zone,
    sortBy = "seatNumber",
    sortDir = "asc",
  } = query;

  const filter = {};

  if (zone && zone !== "all") filter.zone = zone;

  if (search.trim()) {
    filter.$or = [
      { seatNumber: { $regex: search, $options: "i" } },
    ];
  }

  const skip = (page - 1) * limit;

  const seats = await Seat.find(filter)
    .sort({ [sortBy]: sortDir === "asc" ? 1 : -1 })
    .skip(skip)
    .limit(Number(limit));

  const seatIds = seats.map((s) => s._id);
  const { start: todayStart, end: todayEnd } = officialTodayRange();
  const now = getOfficialNow();
  const noShowCutoff = new Date(now.getTime() - NO_SHOW_MINUTES * 60_000);

  const [historicalAgg, todayAgg] = await Promise.all([
    Reservation.aggregate([
      { $match: { seat: { $in: seatIds }, status: { $in: ["completed", "cancelled", "no_show"] } } },
      { $group: { _id: "$seat", count: { $sum: 1 } } },
    ]),

    Reservation.aggregate([
      {
        $match: {
          seat: { $in: seatIds },
          $or: [
            { status: "active", endTime: { $gt: now } },
            { status: "pending", startTime: { $gt: noShowCutoff }, endTime: { $gt: now } },
          ],
          startTime: { $lt: todayEnd },
          endTime: { $gt: todayStart },
        },
      },
      { $group: { _id: "$seat", count: { $sum: 1 } } },
    ]),
  ]);

  const historicalMap = Object.fromEntries(
    historicalAgg.map((r) => [r._id.toString(), r.count])
  );

  const activeMap = Object.fromEntries(
    todayAgg.map((r) => [r._id.toString(), r.count])
  );

  return {
    seats: seats.map((s) => ({
      ...s.toObject(),
      historicalReservations: historicalMap[s._id] || 0,
      activeReservationsToday: activeMap[s._id] || 0,
    })),
    pagination: {
      page: Number(page),
      limit: Number(limit),
    },
  };
};

// ─────────────────────────────────────────────
// CREATE SEAT
// ─────────────────────────────────────────────
export const createSeatService = async (data) => {
  return await Seat.create(data);
};

// ─────────────────────────────────────────────
// UPDATE SEAT
// ─────────────────────────────────────────────
export const updateSeatService = async (id, data) => {
  return await Seat.findByIdAndUpdate(id, data, {
    returnDocument: "after",
    runValidators: true,
  });
};

// ─────────────────────────────────────────────
// DELETE SEAT
// ─────────────────────────────────────────────
export const deleteSeatService = async (id) => {
  return await Seat.findByIdAndDelete(id);
};

// ─────────────────────────────────────────────
// BULK GENERATE
// ─────────────────────────────────────────────
export const bulkGenerateSeatsService = async ({
  prefix,
  start,
  end,
  zone,
}) => {
  const seats = [];

  for (let i = Number(start); i <= Number(end); i++) {
    seats.push({
      seatNumber: `${prefix}-${i}`,
      zone: zone || "general",
    });
  }

  return await Seat.insertMany(seats, { ordered: false });
};

// ─────────────────────────────────────────────
// SEAT TIMELINE
// ─────────────────────────────────────────────
export const getSeatTimelineService = async (seatId, date) => {
  const { start, end } = date ? officialDateRange(date) : officialTodayRange();

  return await Reservation.find({
    seat: seatId,
    startTime: { $lt: end },
    endTime: { $gt: start },
  }).populate("user", "fullName name email universityId avatar photo department");
};
