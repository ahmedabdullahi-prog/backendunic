/**
 * analyticsService.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Single source of truth for ALL analytics data.
 * Uses the REAL models already in use by adminService.js:
 *   - "seat reservations"  -> Reservation  (model/Reservation.js)
 *   - "book borrows"       -> Borrow       (model/Borrow.js)
 * (There is no SeatReservation / BookReservation model in this codebase.)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import User        from "../model/User.js";
import Seat         from "../model/Seat.js";
import Reservation  from "../model/Reservation.js"; // seat reservations
import Borrow        from "../model/Borrow.js";       // book borrows
import Book          from "../model/Book.js";

// ─── tiny helpers ─────────────────────────────────────────────────────────────
const startOf = (d) => { const t = new Date(d); t.setHours(0, 0, 0, 0);      return t; };
const endOf   = (d) => { const t = new Date(d); t.setHours(23, 59, 59, 999); return t; };
const daysAgo = (n)  => { const t = new Date(); t.setDate(t.getDate() - n);  return t; };

// Borrow model status values, matching adminService.js usage:
//   "pending"  -> awaiting admin approval
//   "active"   -> currently borrowed, not yet due
//   "overdue"  -> currently borrowed, past due date
//   "returned" -> returned
//   "rejected" -> request rejected
const BORROW_CURRENT_STATUSES = ["active", "overdue"];
const BORROW_ALL_TIME_STATUSES = ["active", "overdue", "returned"];

// ─────────────────────────────────────────────────────────────────────────────
// 1.  EXTENDED DASHBOARD STATS
// ─────────────────────────────────────────────────────────────────────────────
export async function getExtendedDashboardStats() {
  const now    = new Date();
  const todayS = startOf(now);
  const todayE = endOf(now);

  const [
    totalStudents,
    verifiedStudents,
    activeTodayUsers,
    totalSeats,
    availableSeats,
    occupiedSeats,
    reservationsToday,
    noShowToday,
    totalBooks,
    borrowedBooks,
    overdueBooks,
    mostUsedSeatRaw,
    mostActiveStudentRaw,
    mostBorrowedBookRaw,
    mostPopularZoneRaw,
  ] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({ universityVerified: true }),
    Reservation.distinct("user", {
      status:    { $in: ["active", "completed", "pending"] },
      startTime: { $lte: todayE },
      endTime:   { $gte: todayS },
    }).then((ids) => ids.length),
    Seat.countDocuments(),
    Seat.countDocuments({ status: "available" }),
    Seat.countDocuments({ status: "occupied"  }),
    Reservation.countDocuments({ createdAt: { $gte: todayS, $lte: todayE } }),
    Reservation.countDocuments({
      status:    "no_show",
      createdAt: { $gte: todayS, $lte: todayE },
    }),
    Book.countDocuments(),
    Borrow.countDocuments({ status: "active" }),
    Borrow.countDocuments({ status: "overdue" }),
    Reservation.aggregate([
      { $group:  { _id: "$seat", count: { $sum: 1 } } },
      { $sort:   { count: -1 } },
      { $limit:  1 },
      { $lookup: { from: "seats", localField: "_id", foreignField: "_id", as: "s" } },
      { $unwind: "$s" },
      { $project: { seatNumber: "$s.seatNumber", count: 1 } },
    ]),
    Reservation.aggregate([
      { $group:  { _id: "$user", count: { $sum: 1 } } },
      { $sort:   { count: -1 } },
      { $limit:  1 },
      { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "u" } },
      // preserveNullAndEmptyArrays: true — if the user ref doesn't resolve
      // (deleted account, stale ref, collection mismatch), keep the row
      // instead of $unwind silently dropping it and making this look empty.
      { $unwind: { path: "$u", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          name:  "$u.name",
          fullName: "$u.fullName",
          count: 1,
        },
      },
    ]),
    Borrow.aggregate([
      { $group:  { _id: "$book", count: { $sum: 1 } } },
      { $sort:   { count: -1 } },
      { $limit:  1 },
      { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "b" } },
      { $unwind: "$b" },
      { $project: { title: "$b.title", count: 1 } },
    ]),
    Reservation.aggregate([
      { $lookup: { from: "seats", localField: "seat", foreignField: "_id", as: "s" } },
      { $unwind: "$s" },
      { $group:  { _id: "$s.zone", count: { $sum: 1 } } },
      { $sort:   { count: -1 } },
    ]),
  ]);

  const totalZone   = mostPopularZoneRaw.reduce((a, z) => a + z.count, 0);
  const topZone     = mostPopularZoneRaw[0];
  const ZONE_LABELS = { general: "General", girls_only: "Girls Only" };
  const mostPopularZone = topZone
    ? {
        name: ZONE_LABELS[topZone._id] || topZone._id,
        pct:  totalZone ? Math.round((topZone.count / totalZone) * 100) : 0,
      }
    : null;

  return {
    totalStudents,
    verifiedStudents,
    activeTodayUsers,
    totalSeats,
    availableSeats,
    occupiedSeats,
    reservationsToday,
    totalBooks,
    borrowedBooks,
    overdueBooks,
    noShowToday,
    mostUsedSeat:      mostUsedSeatRaw[0]
      ? { seatNumber: mostUsedSeatRaw[0].seatNumber, count: mostUsedSeatRaw[0].count }
      : null,
    mostActiveStudent: mostActiveStudentRaw[0]
      ? {
          name:  mostActiveStudentRaw[0].name || mostActiveStudentRaw[0].fullName || "Unknown user",
          count: mostActiveStudentRaw[0].count,
        }
      : null,
    mostBorrowedBook:  mostBorrowedBookRaw[0]
      ? { title: mostBorrowedBookRaw[0].title, count: mostBorrowedBookRaw[0].count }
      : null,
    mostPopularZone,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 2.  RESERVATION TREND  (last 14 days)
// ─────────────────────────────────────────────────────────────────────────────
export async function getReservationTrend() {
  const since = daysAgo(13);

  const [seatRows, bookRows] = await Promise.all([
    Reservation.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%m/%d", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort:  { _id: 1 } },
    ]),
    Borrow.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%m/%d", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort:  { _id: 1 } },
    ]),
  ]);

  const map = {};
  for (let i = 13; i >= 0; i--) {
    const d   = daysAgo(i);
    const key = `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
    map[key]  = { date: key, seatReservations: 0, bookReservations: 0 };
  }
  seatRows.forEach((r) => { if (map[r._id]) map[r._id].seatReservations = r.count; });
  bookRows.forEach((r) => { if (map[r._id]) map[r._id].bookReservations = r.count; });

  return Object.values(map);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3.  RESERVATION STATUS BREAKDOWN
// ─────────────────────────────────────────────────────────────────────────────
export async function getReservationStatusBreakdown() {
  const [seatAgg, bookAgg] = await Promise.all([
    Reservation.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    Borrow.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
  ]);

  const toObj = (agg) =>
    agg.reduce((acc, r) => { acc[r._id] = r.count; return acc; }, {});

  return { seat: toObj(seatAgg), book: toObj(bookAgg) };
}

// ─────────────────────────────────────────────────────────────────────────────
// 4.  TOP RESERVED BOOKS
// ─────────────────────────────────────────────────────────────────────────────
export async function getTopReservedBooks(limit = 5) {
  return Borrow.aggregate([
    { $group:  { _id: "$book", count: { $sum: 1 } } },
    { $sort:   { count: -1 } },
    { $limit:  limit },
    { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "b" } },
    { $unwind: "$b" },
    { $project: { title: "$b.title", author: "$b.author", coverImage: "$b.coverImage", count: 1 } },
  ]);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5.  PENDING APPROVALS
// ─────────────────────────────────────────────────────────────────────────────
export async function getPendingApprovals(limit = 10) {
  const rows = await Borrow.find({ status: "pending" })
    .sort({ createdAt: 1 })
    .limit(limit)
    .populate("user", "fullName email studentId")
    .populate("book", "title author")
    .lean();

  return rows.map((r) => ({
    id:              r._id,
    book:            r.book?.title    ?? "Unknown",
    student:         r.user?.email    ?? "Unknown",
    studentFullName: r.user?.fullName ?? "",
    studentId:       r.user?.studentId,
    requestedAt:     r.createdAt,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// 5b.  PENDING SEAT APPROVALS  (Reservation.status === "pending")
// ─────────────────────────────────────────────────────────────────────────────
export async function getPendingSeatApprovals(limit = 10) {
  const rows = await Reservation.find({ status: "pending" })
    .sort({ createdAt: 1 })
    .limit(limit)
    .populate("user", "fullName name email studentId")
    .populate("seat", "seatNumber zone")
    .lean();

  return rows.map((r) => ({
    id:              r._id,
    book:            r.seat?.seatNumber ? `Seat ${r.seat.seatNumber}` : "Unknown seat",
    student:         r.user?.email ?? r.user?.name ?? "Unknown",
    studentFullName: r.user?.fullName ?? r.user?.name ?? "",
    studentId:       r.user?.studentId,
    requestedAt:     r.createdAt,
  }));
}


export async function getRecentActivity(limit = 20) {
  const half = Math.ceil(limit / 2);

  const [seatEvents, bookEvents] = await Promise.all([
    Reservation.find()
      .sort({ updatedAt: -1 })
      .limit(half)
      .populate("user", "fullName")
      .populate("seat", "seatNumber zone")
      .lean(),
    Borrow.find()
      .sort({ updatedAt: -1 })
      .limit(half)
      .populate("user", "fullName")
      .populate("book", "title")
      .lean(),
  ]);

  const STATUS_LABEL = {
    active:    "checked in",
    completed: "checked out",
    pending:   "reserved",
    cancelled: "cancelled",
    no_show:   "no-show",
    approved:  "approved",
    rejected:  "rejected",
    overdue:   "overdue",
    returned:  "returned",
  };

  const seatMapped = seatEvents.map((e) => ({
    id:        e._id,
    type:      "seat",
    action:    `Seat ${e.seat?.seatNumber ?? "?"} — ${STATUS_LABEL[e.status] ?? e.status}`,
    student:   e.user?.fullName ?? "Unknown",
    book:      null,
    status:    e.status,
    timestamp: e.updatedAt,
  }));

  const bookMapped = bookEvents.map((e) => ({
    id:        e._id,
    type:      "book",
    action:    `"${e.book?.title ?? "?"}" — ${STATUS_LABEL[e.status] ?? e.status}`,
    student:   e.user?.fullName ?? "Unknown",
    book:      e.book?.title ?? null,
    status:    e.status,
    timestamp: e.updatedAt,
  }));

  return [...seatMapped, ...bookMapped]
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, limit);
}

// ─────────────────────────────────────────────────────────────────────────────
// 7.  PEAK HOURS DATA
// ─────────────────────────────────────────────────────────────────────────────
export async function getPeakHoursData() {
  const agg = await Reservation.aggregate([
    { $project: { hour: { $hour: "$startTime" } } },
    { $group:   { _id: "$hour", count: { $sum: 1 } } },
    { $sort:    { _id: 1 } },
  ]);

  const map = {};
  agg.forEach((r) => { map[r._id] = r.count; });

  const fmt = (h) =>
    h === 0 ? "12AM" : h < 12 ? `${h}AM` : h === 12 ? "12PM" : `${h - 12}PM`;

  return Array.from({ length: 10 }, (_, i) => {
    const h = i + 7; // 7 AM … 4 PM
    return { hour: fmt(h), count: map[h] ?? 0 };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 8.  ZONE DATA
// ─────────────────────────────────────────────────────────────────────────────
export async function getZoneData() {
  const agg = await Reservation.aggregate([
    { $lookup: { from: "seats", localField: "seat", foreignField: "_id", as: "s" } },
    { $unwind: "$s" },
    { $group:  { _id: "$s.zone", value: { $sum: 1 } } },
  ]);

  const ZONE_LABELS = { general: "General", girls_only: "Girls Only" };
  return agg.map((z) => ({
    name:  ZONE_LABELS[z._id] || z._id,
    value: z.value,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// 9.  DAILY RESERVATION TREND
// ─────────────────────────────────────────────────────────────────────────────
export async function getDailyReservationTrend(days = 14) {
  const since = daysAgo(days - 1);

  const agg = await Reservation.aggregate([
    { $match: { createdAt: { $gte: since } } },
    {
      $group: {
        _id:   { $dateToString: { format: "%m/%d", date: "$createdAt" } },
        count: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const map = {};
  agg.forEach((r) => { map[r._id] = r.count; });

  return Array.from({ length: days }, (_, i) => {
    const d   = daysAgo(days - 1 - i);
    const key = `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
    return { date: key, count: map[key] ?? 0 };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 10.  SIMPLE DASHBOARD STATS
// ─────────────────────────────────────────────────────────────────────────────
export async function getDashboardStats() {
  const now    = new Date();
  const todayS = startOf(now);
  const todayE = endOf(now);

  const [totalUsers, totalReservations, activeToday] = await Promise.all([
    User.countDocuments({ role: "student" }),
    Reservation.countDocuments(),
    Reservation.countDocuments({
      status:    { $in: ["active", "pending"] },
      startTime: { $lte: todayE },
      endTime:   { $gte: todayS },
    }),
  ]);

  return { totalUsers, totalReservations, activeToday };
}

// ─────────────────────────────────────────────────────────────────────────────
// 11.  TOP SEATS
// ─────────────────────────────────────────────────────────────────────────────
export async function getTopSeats(limit = 8) {
  const agg = await Reservation.aggregate([
    { $group:  { _id: "$seat", count: { $sum: 1 } } },
    { $sort:   { count: -1 } },
    { $limit:  limit },
    { $lookup: { from: "seats", localField: "_id", foreignField: "_id", as: "s" } },
    { $unwind: "$s" },
    { $project: { seatNumber: "$s.seatNumber", count: 1 } },
  ]);
  return agg.map((s) => ({ seatNumber: s.seatNumber, count: s.count }));
}

// ─────────────────────────────────────────────────────────────────────────────
// 12.  TOP STUDENTS
// ─────────────────────────────────────────────────────────────────────────────
export async function getTopStudents(limit = 7) {
  return Reservation.aggregate([
    { $group:  { _id: "$user", count: { $sum: 1 } } },
    { $sort:   { count: -1 } },
    { $limit:  limit },
    { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "u" } },
    { $unwind: { path: "$u", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        fullName:  { $ifNull: ["$u.name", "$u.fullName"] },
        email:     "$u.email",
        studentId: "$u.studentId",
        count:     1,
      },
    },
  ]);
}

// ─────────────────────────────────────────────────────────────────────────────
// 13.  PEAK HOUR (single string e.g. "9AM")
// ─────────────────────────────────────────────────────────────────────────────
export async function getPeakHour() {
  const agg = await Reservation.aggregate([
    { $project: { hour: { $hour: "$startTime" } } },
    { $group:   { _id: "$hour", count: { $sum: 1 } } },
    { $sort:    { count: -1 } },
    { $limit:   1 },
  ]);
  if (!agg[0]) return "—";
  const h = agg[0]._id;
  return h === 0 ? "12AM" : h < 12 ? `${h}AM` : h === 12 ? "12PM" : `${h - 12}PM`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 14.  HEATMAP  (7 days × 10 hours)
// ─────────────────────────────────────────────────────────────────────────────
export async function getHeatmap() {
  const agg = await Reservation.aggregate([
    {
      $project: {
        dayOfWeek: { $subtract: [{ $dayOfWeek: "$startTime" }, 2] }, // Mon=0
        hour:      { $subtract: [{ $hour:      "$startTime" }, 7] }, // 7AM=0
      },
    },
    { $match: { dayOfWeek: { $gte: 0, $lte: 6 }, hour: { $gte: 0, $lte: 9 } } },
    { $group: { _id: { day: "$dayOfWeek", hour: "$hour" }, count: { $sum: 1 } } },
  ]);

  return Array.from({ length: 7 }, (_, day) => ({
    values: Array.from({ length: 10 }, (__, hour) => {
      const found = agg.find((h) => h._id.day === day && h._id.hour === hour);
      return found?.count ?? 0;
    }),
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// 15.  MORNING VS AFTERNOON  (last 7 days)
// ─────────────────────────────────────────────────────────────────────────────
export async function getMorningVsAfternoon() {
  const sevenAgo = daysAgo(6);
  const agg = await Reservation.aggregate([
    { $match: { createdAt: { $gte: sevenAgo } } },
    {
      $project: {
        dayOfWeek: { $dayOfWeek: "$startTime" },
        isMorning: { $lt: [{ $hour: "$startTime" }, 12] },
      },
    },
    {
      $group: {
        _id:   { dayOfWeek: "$dayOfWeek", isMorning: "$isMorning" },
        count: { $sum: 1 },
      },
    },
  ]);

  const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const map = {};
  agg.forEach((r) => {
    const label = DAY_LABELS[(r._id.dayOfWeek || 1) - 1] || "Unknown";
    if (!map[label]) map[label] = { label, morning: 0, afternoon: 0 };
    if (r._id.isMorning) map[label].morning   += r.count;
    else                  map[label].afternoon += r.count;
  });
  return Object.values(map);
}

// ─────────────────────────────────────────────────────────────────────────────
// 16.  OVERVIEW KPIs
// ─────────────────────────────────────────────────────────────────────────────
export async function getOverviewKpis() {
  const now         = new Date();
  const todayS      = startOf(now);
  const todayE      = endOf(now);
  const thirtyAgo   = daysAgo(30);
  const prevThirtyS = daysAgo(60);
  const prevThirtyE = daysAgo(31);

  const [
    totalUsers,
    newUsersThisMonth,
    newUsersPrevMonth,
    totalSeatRes,
    seatResThisMonth,
    seatResPrevMonth,
    totalBookRes,
    bookResThisMonth,
    bookResPrevMonth,
    activeToday,
    totalBooks,
    borrowedBooks,
  ] = await Promise.all([
    User.countDocuments({ role: "student" }),
    User.countDocuments({ role: "student", createdAt: { $gte: thirtyAgo } }),
    User.countDocuments({ role: "student", createdAt: { $gte: prevThirtyS, $lte: prevThirtyE } }),
    Reservation.countDocuments(),
    Reservation.countDocuments({ createdAt: { $gte: thirtyAgo } }),
    Reservation.countDocuments({ createdAt: { $gte: prevThirtyS, $lte: prevThirtyE } }),
    Borrow.countDocuments(),
    Borrow.countDocuments({ createdAt: { $gte: thirtyAgo } }),
    Borrow.countDocuments({ createdAt: { $gte: prevThirtyS, $lte: prevThirtyE } }),
    Reservation.countDocuments({
      status:    { $in: ["active", "pending"] },
      startTime: { $lte: todayE },
      endTime:   { $gte: todayS },
    }),
    Book.countDocuments(),
    Borrow.countDocuments({ status: "active" }),
  ]);

  const pctChange = (curr, prev) =>
    prev === 0 ? null : Math.round(((curr - prev) / prev) * 100);

  return {
    totalUsers,
    newUsersThisMonth,
    userGrowthPct:         pctChange(newUsersThisMonth, newUsersPrevMonth),
    totalSeatReservations: totalSeatRes,
    seatResThisMonth,
    seatResGrowthPct:      pctChange(seatResThisMonth, seatResPrevMonth),
    totalBookReservations: totalBookRes,
    bookResThisMonth,
    bookResGrowthPct:      pctChange(bookResThisMonth, bookResPrevMonth),
    activeToday,
    totalBooks,
    borrowedBooks,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 17.  OVERVIEW MONTHLY TRENDS  (last 12 months)
// ─────────────────────────────────────────────────────────────────────────────
export async function getOverviewMonthlyTrends() {
  const since = daysAgo(365);

  const [seatRows, bookRows, userRows] = await Promise.all([
    Reservation.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort:  { _id: 1 } },
    ]),
    Borrow.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort:  { _id: 1 } },
    ]),
    User.aggregate([
      { $match: { role: "student", createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort:  { _id: 1 } },
    ]),
  ]);

  const months = {};
  for (let i = 11; i >= 0; i--) {
    const d   = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    months[key] = { month: key, seatReservations: 0, bookReservations: 0, newUsers: 0 };
  }
  seatRows.forEach((r) => { if (months[r._id]) months[r._id].seatReservations = r.count; });
  bookRows.forEach((r) => { if (months[r._id]) months[r._id].bookReservations = r.count; });
  userRows.forEach((r) => { if (months[r._id]) months[r._id].newUsers          = r.count; });

  return Object.values(months);
}

// ─────────────────────────────────────────────────────────────────────────────
// 18.  RESERVATION ANALYTICS  (detailed — period-aware)
// ─────────────────────────────────────────────────────────────────────────────
export async function getReservationAnalytics(period = "30d") {
  const days  = period === "7d" ? 7 : period === "12m" ? 365 : 30;
  const fmt   = period === "12m" ? "%Y-%m" : "%Y-%m-%d";
  const since = daysAgo(days - 1);

  const [trend, statusBreakdown, peakHours, zoneBreakdown, heatmap, morningVsAfternoon] =
    await Promise.all([
      Reservation.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: fmt, date: "$createdAt" } }, count: { $sum: 1 } } },
        { $sort:  { _id: 1 } },
      ]).then((rows) => rows.map((r) => ({ date: r._id, count: r.count }))),

      Reservation.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]).then((rows) => rows.reduce((a, r) => { a[r._id] = r.count; return a; }, {})),

      getPeakHoursData(),
      getZoneData(),
      getHeatmap(),
      getMorningVsAfternoon(),
    ]);

  return { trend, statusBreakdown, peakHours, zoneBreakdown, heatmap, morningVsAfternoon };
}

// ─────────────────────────────────────────────────────────────────────────────
// 19.  STUDENT ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getStudentAnalytics() {
  const thirtyAgo = daysAgo(30);

  const [total, verified, newThisMonth, topStudents, registrationTrend] =
    await Promise.all([
      User.countDocuments({ role: "student" }),
      User.countDocuments({ role: "student", universityVerified: true }),
      User.countDocuments({ role: "student", createdAt: { $gte: thirtyAgo } }),
      getTopStudents(10),
      User.aggregate([
        { $match: { role: "student", createdAt: { $gte: thirtyAgo } } },
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
        { $sort:  { _id: 1 } },
      ]).then((rows) => rows.map((r) => ({ date: r._id, count: r.count }))),
    ]);

  return {
    total,
    verified,
    unverified:       total - verified,
    verificationRate: total ? Math.round((verified / total) * 100) : 0,
    newThisMonth,
    topStudents,
    registrationTrend,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 20.  BOOK ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getBookAnalytics() {
  const [total, topBooks, categoryBreakdown] = await Promise.all([
    Book.countDocuments(),
    Borrow.aggregate([
      { $group:  { _id: "$book", count: { $sum: 1 } } },
      { $sort:   { count: -1 } },
      { $limit:  10 },
      { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "b" } },
      { $unwind: "$b" },
      { $project: { title: "$b.title", author: "$b.author", coverImage: "$b.coverImage", count: 1 } },
    ]),
    Book.aggregate([
      { $group: { _id: "$category", count: { $sum: 1 } } },
      { $sort:  { count: -1 } },
    ]).then((rows) => rows.map((r) => ({ category: r._id || "Uncategorized", count: r.count }))),
  ]);

  return { total, topBooks, categoryBreakdown };
}

// ─────────────────────────────────────────────────────────────────────────────
// 21.  BORROWING ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getBorrowingAnalytics() {
  const thirtyAgo = daysAgo(30);

  const [
    totalBorrowed,
    currentlyBorrowed,
    overdue,
    returned,
    borrowingTrend,
    avgDurationAgg,
  ] = await Promise.all([
    Borrow.countDocuments({ status: { $in: BORROW_ALL_TIME_STATUSES } }),
    Borrow.countDocuments({ status: { $in: BORROW_CURRENT_STATUSES } }),
    Borrow.countDocuments({ status: "overdue" }),
    Borrow.countDocuments({ status: "returned" }),
    Borrow.aggregate([
      { $match: { status: { $in: BORROW_ALL_TIME_STATUSES }, createdAt: { $gte: thirtyAgo } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort:  { _id: 1 } },
    ]).then((rows) => rows.map((r) => ({ date: r._id, count: r.count }))),
    Borrow.aggregate([
      { $match: { status: "returned", returnedAt: { $exists: true } } },
      { $project: { duration: { $divide: [{ $subtract: ["$returnedAt", "$borrowedAt"] }, 86400000] } } },
      { $group:   { _id: null, avg: { $avg: "$duration" } } },
    ]),
  ]);

  return {
    totalBorrowed,
    currentlyBorrowed,
    overdue,
    returned,
    returnRate:    totalBorrowed     ? Math.round((returned / totalBorrowed)          * 100) : 0,
    overdueRate:   currentlyBorrowed ? Math.round((overdue  / currentlyBorrowed)       * 100) : 0,
    avgBorrowDays: avgDurationAgg[0] ? Math.round(avgDurationAgg[0].avg)                      : null,
    borrowingTrend,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 22.  LIBRARY USAGE ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getLibraryUsageAnalytics() {
  const now    = new Date();
  const todayS = startOf(now);
  const todayE = endOf(now);

  const [
    totalSeats,
    occupiedNow,
    reservationsToday,
    peakHours,
    zoneBreakdown,
    weeklyUsage,
    noShowRate,
  ] = await Promise.all([
    Seat.countDocuments(),
    Seat.countDocuments({ status: "occupied" }),
    Reservation.countDocuments({ createdAt: { $gte: todayS, $lte: todayE } }),
    getPeakHoursData(),
    getZoneData(),
    Reservation.aggregate([
      { $match: { createdAt: { $gte: daysAgo(6) } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort:  { _id: 1 } },
    ]).then((rows) => rows.map((r) => ({ date: r._id, count: r.count }))),
    Reservation.aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) } } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).then((agg) => {
      const map   = agg.reduce((a, r) => { a[r._id] = r.count; return a; }, {});
      const total = Object.values(map).reduce((a, b) => a + b, 0);
      return total ? Math.round(((map.no_show ?? 0) / total) * 100) : 0;
    }),
  ]);

  return {
    totalSeats,
    occupiedNow,
    availableNow:    totalSeats - occupiedNow,
    occupancyRate:   totalSeats ? Math.round((occupiedNow / totalSeats) * 100) : 0,
    reservationsToday,
    peakHours,
    zoneBreakdown,
    weeklyUsage,
    noShowRate,
  };
}