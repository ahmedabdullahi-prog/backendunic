// service/reportService.js
//
// Single source of truth for report data. Both the JSON endpoint (for the
// on-screen Reports page) and the PDF/Excel export endpoints call
// `buildReport()` so the numbers on screen and in the downloaded file can
// never drift apart.
//
// Supported periods: "daily" | "weekly" | "monthly"
//   daily   -> the given calendar day (00:00–23:59)
//   weekly  -> Mon–Sun containing the given date
//   monthly -> the calendar month containing the given date
//
// Every report also includes `comparison` (same-length previous period)
// so the UI/exports can show "+9% vs last week" style deltas.

import User from "../model/User.js";
import Book from "../model/Book.js";
import Reservation from "../model/Reservation.js";
import Borrow from "../model/Borrow.js";
import Registry from "../model/Registry.js";

const VALID_PERIODS = ["daily", "weekly", "monthly"];

const pctChange = (current, previous) => {
  if (!previous) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10; // 1 decimal
};

// ── Date range resolution ─────────────────────────────────────────────────
export const resolveRange = (period, anchorDateStr) => {
  if (!VALID_PERIODS.includes(period)) {
    throw Object.assign(new Error(`Invalid period "${period}". Use daily, weekly, or monthly.`), {
      statusCode: 400,
    });
  }

  const anchor = anchorDateStr ? new Date(anchorDateStr) : new Date();
  if (Number.isNaN(anchor.getTime())) {
    throw Object.assign(new Error("Invalid date"), { statusCode: 400 });
  }

  let start, end, label;

  if (period === "daily") {
    start = new Date(anchor); start.setHours(0, 0, 0, 0);
    end = new Date(anchor); end.setHours(23, 59, 59, 999);
    label = start.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  } else if (period === "weekly") {
    const day = anchor.getDay(); // 0 = Sun
    const diffToMonday = (day === 0 ? -6 : 1) - day;
    start = new Date(anchor); start.setDate(anchor.getDate() + diffToMonday); start.setHours(0, 0, 0, 0);
    end = new Date(start); end.setDate(start.getDate() + 6); end.setHours(23, 59, 59, 999);
    label = `${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
  } else {
    start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 23, 59, 59, 999);
    label = start.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }

  return { start, end, label };
};

const previousRange = ({ start, end }) => {
  const durationMs = end.getTime() - start.getTime();
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - durationMs);
  return { start: prevStart, end: prevEnd };
};

// ── Summary stats for an arbitrary [start, end] window ────────────────────
const computeSummary = async ({ start, end }) => {
  const [
    totalReservations,
    checkedInReservations,
    noShowCount,
    cancelledCount,
    totalBorrows,
    newStudents,
  ] = await Promise.all([
    Reservation.countDocuments({ createdAt: { $gte: start, $lte: end } }),
    Reservation.countDocuments({ checkedInAt: { $gte: start, $lte: end } }),
    Reservation.countDocuments({ status: "no_show", createdAt: { $gte: start, $lte: end } }),
    Reservation.countDocuments({ status: "cancelled", createdAt: { $gte: start, $lte: end } }),
    Borrow.countDocuments({ createdAt: { $gte: start, $lte: end } }),
    User.countDocuments({ role: "student", createdAt: { $gte: start, $lte: end } }),
  ]);

  const attendanceRate = totalReservations
    ? Math.round((checkedInReservations / totalReservations) * 1000) / 10
    : 0;

  return {
    totalReservations,
    checkedInReservations,
    noShowCount,
    cancelledCount,
    totalBorrows,
    newStudents,
    attendanceRate, // percent
  };
};

// ── Top borrowed books within the window ──────────────────────────────────
const getTopBooks = async ({ start, end }, limit = 5) => {
  const agg = await Borrow.aggregate([
    { $match: { createdAt: { $gte: start, $lte: end } } },
    { $group: { _id: "$book", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: limit },
    { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "bookDoc" } },
    { $unwind: "$bookDoc" },
    { $project: { title: "$bookDoc.title", author: "$bookDoc.author", count: 1 } },
  ]);
  return agg.map((b) => ({ title: b.title, author: b.author, borrowCount: b.count }));
};

// ── Department usage within the window (via Reservation → User → Registry) ─
const getDepartmentUsage = async ({ start, end }) => {
  const agg = await Reservation.aggregate([
    { $match: { createdAt: { $gte: start, $lte: end } } },
    { $lookup: { from: "users", localField: "user", foreignField: "_id", as: "userDoc" } },
    { $unwind: { path: "$userDoc", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: "registries", localField: "userDoc.registryId", foreignField: "_id", as: "regDoc" } },
    { $unwind: { path: "$regDoc", preserveNullAndEmptyArrays: true } },
    {
      $group: {
        _id: { $ifNull: ["$regDoc.department", "Unspecified"] },
        count: { $sum: 1 },
      },
    },
    { $sort: { count: -1 } },
  ]);
  const total = agg.reduce((sum, d) => sum + d.count, 0);
  return agg.map((d) => ({
    department: d._id,
    count: d.count,
    percent: total ? Math.round((d.count / total) * 1000) / 10 : 0,
  }));
};

// ── Daily trend line within the window (for weekly/monthly charts) ────────
const getTrend = async ({ start, end }) => {
  const agg = await Reservation.aggregate([
    { $match: { createdAt: { $gte: start, $lte: end } } },
    { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  return agg.map((r) => ({ date: r._id, count: r.count }));
};

// ── Overdue snapshot (not range-bound — it's "as of report generation") ───
const getOverdueSnapshot = () => Borrow.countDocuments({ status: "overdue" });

// ── Public entrypoint ──────────────────────────────────────────────────────
export const buildReport = async ({ period, date }) => {
  const range = resolveRange(period, date);
  const prevRange = previousRange(range);

  const [summary, prevSummary, topBooks, departmentUsage, trend, overdueBooks] = await Promise.all([
    computeSummary(range),
    computeSummary(prevRange),
    getTopBooks(range),
    getDepartmentUsage(range),
    getTrend(range),
    getOverdueSnapshot(),
  ]);

  const comparison = {
    totalReservationsChangePct: pctChange(summary.totalReservations, prevSummary.totalReservations),
    totalBorrowsChangePct: pctChange(summary.totalBorrows, prevSummary.totalBorrows),
    attendanceRateChangePct: pctChange(summary.attendanceRate, prevSummary.attendanceRate),
    newStudentsChangePct: pctChange(summary.newStudents, prevSummary.newStudents),
    previousPeriod: { start: prevRange.start, end: prevRange.end },
  };

  return {
    period,
    rangeLabel: range.label,
    generatedAt: new Date(),
    range: { start: range.start, end: range.end },
    summary: { ...summary, overdueBooks },
    comparison,
    topBooks,
    departmentUsage,
    trend,
  };
};