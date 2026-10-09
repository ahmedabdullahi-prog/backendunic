import Seat from "../model/Seat.js";
import Reservation from "../model/Reservation.js";
import { getOfficialNow, officialTodayRange } from "../utils/officialtime.js";

// ─────────────────────────────────────────────
// PUBLIC SEAT MAP LOGIC
// ─────────────────────────────────────────────
export const fetchSeatMap = async () => {
  const seats = await Seat.find().sort({ seatNumber: 1 });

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

  const [totalAgg, todayAgg] = await Promise.all([
    Reservation.aggregate([
      { $match: { seat: { $in: seatIds } } },
      { $group: { _id: "$seat", count: { $sum: 1 } } },
    ]),

    Reservation.aggregate([
      {
        $match: {
          seat: { $in: seatIds },
          status: { $in: ["pending", "active"] },
        },
      },
      { $group: { _id: "$seat", count: { $sum: 1 } } },
    ]),
  ]);

  const totalMap = Object.fromEntries(
    totalAgg.map((r) => [r._id.toString(), r.count])
  );

  const activeMap = Object.fromEntries(
    todayAgg.map((r) => [r._id.toString(), r.count])
  );

  return {
    seats: seats.map((s) => ({
      ...s.toObject(),
      totalReservations: totalMap[s._id] || 0,
      activeSlotsToday: activeMap[s._id] || 0,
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
  const target = date ? new Date(date) : new Date();

  const start = new Date(target);
  start.setHours(0, 0, 0, 0);

  const end = new Date(target);
  end.setHours(23, 59, 59, 999);

  return await Reservation.find({
    seat: seatId,
    startTime: { $lte: end },
    endTime: { $gte: start },
  }).populate("user", "fullName email studentId");
};
