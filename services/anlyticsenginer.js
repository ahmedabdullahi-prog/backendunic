/**
 * analyticsEngine.js  –  Phase 3
 *
 * Rules:
 *  - Every number that reaches the AI comes from a real MongoDB aggregation.
 *  - No hardcoded statistics, no mock data, no invented figures.
 *  - The AI only receives structured JSON; it never queries the DB itself.
 */

import mongoose from "mongoose";

// ─── LAZY MODEL GETTERS ───────────────────────────────────────────────────────
const M = {
  User:        () => mongoose.model("User"),
  Book:        () => mongoose.model("Book"),
  Reservation: () => mongoose.model("Reservation"),
  Borrow:      () => mongoose.model("Borrow"),
};

const safeModel = (name) => {
  try { return mongoose.model(name); }
  catch { return null; }
};

// ─── DATE HELPERS ─────────────────────────────────────────────────────────────
const startOf = (unit) => {
  const d = new Date();
  if (unit === "day")   { d.setHours(0, 0, 0, 0); }
  if (unit === "week")  { d.setDate(d.getDate() - d.getDay()); d.setHours(0, 0, 0, 0); }
  if (unit === "month") { d.setDate(1); d.setHours(0, 0, 0, 0); }
  return d;
};

const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(0, 0, 0, 0);
  return d;
};

// ─────────────────────────────────────────────────────────────────────────────
// DIAGNOSTICS — data coverage check (helps debug "no data" errors)
// ─────────────────────────────────────────────────────────────────────────────
export async function getDataCoverage() {
  const [
    totalUsers,
    totalBooks,
    totalReservations,
    totalBorrows,
    totalStudents,
    activeReservations,
    activeBorrows,
  ] = await Promise.allSettled([
    M.User().estimatedDocumentCount(),
    M.Book().estimatedDocumentCount(),
    M.Reservation().estimatedDocumentCount(),
    M.Borrow().estimatedDocumentCount(),
    M.User().countDocuments({ role: "student" }),
    M.Reservation().countDocuments({ status: "active" }),
    M.Borrow().countDocuments({ status: "borrowed" }),
  ]);

  const v = (r) => r.status === "fulfilled" ? (r.value ?? 0) : 0;

  return {
    totalUsers:         v(totalUsers),
    totalBooks:         v(totalBooks),
    totalReservations:  v(totalReservations),
    totalBorrows:       v(totalBorrows),
    totalStudents:      v(totalStudents),
    activeReservations: v(activeReservations),
    activeBorrows:      v(activeBorrows),
    generatedAt:        new Date().toISOString(),
    healthy: v(totalUsers) > 0 || v(totalBooks) > 0,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. DASHBOARD
// ─────────────────────────────────────────────────────────────────────────────
export async function getDashboardAnalytics() {
  const SeatModel = safeModel("Seat");

  const [
    totalUsers,
    verifiedStudents,
    activeUsersToday,
    totalBooks,
    availableBooks,
    borrowedBooks,
    totalSeats,
    availableSeats,
    activeReservations,
    noShowsToday,
    newUsersThisMonth,
    newBorrowsThisMonth,
  ] = await Promise.allSettled([
    M.User().countDocuments(),
    M.User().countDocuments({ role: "student", status: "active" }),
    M.User().countDocuments({ lastActive: { $gte: startOf("day") } }),
    M.Book().countDocuments(),
    M.Book().countDocuments({ availableCopies: { $gt: 0 } }),
    M.Borrow().countDocuments({ status: "borrowed" }),
    SeatModel ? SeatModel.countDocuments() : Promise.resolve(null),
    SeatModel ? SeatModel.countDocuments({ status: "available" }) : Promise.resolve(null),
    M.Reservation().countDocuments({ status: "active" }),
    M.Reservation().countDocuments({ status: "no_show", startTime: { $gte: startOf("day") } }),
    M.User().countDocuments({ createdAt: { $gte: startOf("month") } }),
    M.Borrow().countDocuments({ createdAt: { $gte: startOf("month") } }),
  ]);

  const v = (r, fallback = null) => r.status === "fulfilled" ? r.value : fallback;

  return {
    totalUsers:         v(totalUsers, 0),
    verifiedStudents:   v(verifiedStudents, 0),
    activeUsersToday:   v(activeUsersToday, 0),
    totalBooks:         v(totalBooks, 0),
    availableBooks:     v(availableBooks, 0),
    borrowedBooks:      v(borrowedBooks, 0),
    totalSeats:         v(totalSeats),
    availableSeats:     v(availableSeats),
    activeReservations: v(activeReservations, 0),
    noShowsToday:       v(noShowsToday, 0),
    newUsersThisMonth:  v(newUsersThisMonth, 0),
    newBorrowsThisMonth:v(newBorrowsThisMonth, 0),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. RESERVATION ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getReservationAnalytics() {
  const Res = M.Reservation();

  const results = await Promise.allSettled([
    Res.countDocuments({ createdAt: { $gte: startOf("day") } }),
    Res.countDocuments({ createdAt: { $gte: startOf("week") } }),
    Res.countDocuments({ createdAt: { $gte: startOf("month") } }),
    Res.countDocuments({ status: "no_show",  createdAt: { $gte: startOf("month") } }),
    Res.countDocuments({ status: { $in: ["checked_in","completed"] }, createdAt: { $gte: startOf("month") } }),

    // Peak hour
    Res.aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) } } },
      { $group: { _id: { $hour: "$startTime" }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 3 },
    ]),

    // Zone breakdown
    Res.aggregate([
      { $match: { createdAt: { $gte: startOf("month") } } },
      { $group: { _id: "$zone", total: { $sum: 1 } } },
      { $sort: { total: -1 } },
    ]),

    // Top seats
    Res.aggregate([
      { $match: { createdAt: { $gte: startOf("month") } } },
      { $group: { _id: "$seatNumber", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 5 },
      { $project: { seat: "$_id", count: 1, _id: 0 } },
    ]),

    // Daily trend — last 30 days
    Res.aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) } } },
      { $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          count: { $sum: 1 },
      }},
      { $sort: { _id: 1 } },
    ]),

    // Busiest day of week
    Res.aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) } } },
      { $group: { _id: { $dayOfWeek: "$createdAt" }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 1 },
    ]),

    // Avg reservation duration (minutes)
    Res.aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) }, endTime: { $exists: true } } },
      { $project: {
          duration: { $divide: [{ $subtract: ["$endTime","$startTime"] }, 60000] },
      }},
      { $group: { _id: null, avg: { $avg: "$duration" } } },
    ]),
  ]);

  const v  = (i, fallback = null) => results[i].status === "fulfilled" ? results[i].value : fallback;
  const today        = v(0, 0);
  const thisWeek     = v(1, 0);
  const thisMonth    = v(2, 0);
  const noShowCount  = v(3, 0);
  const checkedIn    = v(4, 0);
  const peakHourData = v(5, []);
  const zoneData     = v(6, []);
  const topSeats     = v(7, []);
  const dailyTrend   = v(8, []);
  const busiestDay   = v(9, []);
  const durationData = v(10, []);

  const totalForRate   = noShowCount + checkedIn;
  const noShowRate     = totalForRate ? Math.round((noShowCount / totalForRate) * 100) : 0;
  const attendanceRate = totalForRate ? Math.round((checkedIn    / totalForRate) * 100) : 0;

  const ZONE_CAPS = { "General Zone": 35, "Girls Only Zone": 5 };
  const zoneStats = zoneData.map((z) => ({
    zone: z._id || "Unknown",
    reservations: z.total,
    utilization: ZONE_CAPS[z._id]
      ? Math.min(100, Math.round((z.total / (ZONE_CAPS[z._id] * 30)) * 100))
      : null,
  }));

  const days = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const peakHour = peakHourData[0]
    ? `${String(peakHourData[0]._id).padStart(2,"0")}:00 – ${String(peakHourData[0]._id + 1).padStart(2,"0")}:00`
    : null;
  const busiestDayName = busiestDay[0] ? days[busiestDay[0]._id - 1] : null;
  const avgDurationMin = durationData[0] ? Math.round(durationData[0].avg) : null;

  return {
    today, thisWeek, thisMonth,
    noShowRate, attendanceRate,
    peakHour, busiestDayName, avgDurationMin,
    zoneStats, topSeats, dailyTrend,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. BOOK ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getBookAnalytics() {
  const results = await Promise.allSettled([
    M.Book().countDocuments(),
    M.Book().countDocuments({ createdAt: { $gte: startOf("month") } }),

    // Top borrowed (30 days)
    M.Borrow().aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) } } },
      { $group: { _id: "$book", borrows: { $sum: 1 } } },
      { $sort: { borrows: -1 } },
      { $limit: 10 },
      { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "bookData" } },
      { $unwind: "$bookData" },
      { $project: { title: "$bookData.title", author: "$bookData.author", category: "$bookData.category", borrows: 1, _id: 0 } },
    ]),

    // By category
    M.Book().aggregate([
      { $group: { _id: "$category", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $project: { category: "$_id", count: 1, _id: 0 } },
    ]),

    // Never borrowed
    M.Book().aggregate([
      { $lookup: { from: "borrows", localField: "_id", foreignField: "book", as: "records" } },
      { $match: { records: { $size: 0 } } },
      { $count: "count" },
    ]).then((r) => r[0]?.count ?? 0),

    // Low stock
    M.Book().countDocuments({ availableCopies: { $lt: 2, $gte: 0 } }),

    // By author (top 10)
    M.Borrow().aggregate([
      { $match: { createdAt: { $gte: daysAgo(90) } } },
      { $group: { _id: "$book", borrows: { $sum: 1 } } },
      { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "b" } },
      { $unwind: "$b" },
      { $group: { _id: "$b.author", totalBorrows: { $sum: "$borrows" } } },
      { $sort: { totalBorrows: -1 } },
      { $limit: 10 },
      { $project: { author: "$_id", totalBorrows: 1, _id: 0 } },
    ]),

    // Least borrowed (bottom 5, excluding never-borrowed)
    M.Borrow().aggregate([
      { $group: { _id: "$book", borrows: { $sum: 1 } } },
      { $sort: { borrows: 1 } },
      { $limit: 5 },
      { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "b" } },
      { $unwind: "$b" },
      { $project: { title: "$b.title", author: "$b.author", borrows: 1, _id: 0 } },
    ]),
  ]);

  const v = (i, fb = null) => results[i].status === "fulfilled" ? results[i].value : fb;

  return {
    total:          v(0, 0),
    addedThisMonth: v(1, 0),
    topBorrowed:    v(2, []),
    byCategory:     v(3, []),
    neverBorrowed:  v(4, 0),
    lowStock:       v(5, 0),
    topAuthors:     v(6, []),
    leastBorrowed:  v(7, []),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. BORROW / RETURN ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getBorrowAnalytics() {
  const Borrow = M.Borrow();

  const results = await Promise.allSettled([
    Borrow.countDocuments({ status: "borrowed" }),
    Borrow.countDocuments({ status: "borrowed", dueDate: { $lt: new Date() } }),
    Borrow.countDocuments({ status: "returned", returnedAt: { $gte: startOf("month") } }),
    Borrow.countDocuments({ createdAt: { $gte: startOf("month") } }),

    Borrow.aggregate([
      { $match: { status: "returned", returnedAt: { $exists: true } } },
      { $project: { duration: { $divide: [{ $subtract: ["$returnedAt","$borrowedAt"] }, 86400000] } } },
      { $group: { _id: null, avg: { $avg: "$duration" } } },
    ]),

    Borrow.aggregate([
      { $match: { fine: { $gt: 0 }, finePaid: { $ne: true } } },
      { $group: { _id: null, total: { $sum: "$fine" } } },
    ]),

    Borrow.find({ status: "borrowed", dueDate: { $lt: new Date() } })
      .sort({ dueDate: 1 })
      .limit(5)
      .populate("book", "title author")
      .populate("user", "name studentId")
      .lean(),

    // Borrows by day (last 30)
    Borrow.aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) } } },
      { $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          count: { $sum: 1 },
      }},
      { $sort: { _id: 1 } },
    ]),
  ]);

  const v = (i, fb = null) => results[i].status === "fulfilled" ? results[i].value : fb;

  const active          = v(0, 0);
  const overdue         = v(1, 0);
  const returnedMonth   = v(2, 0);
  const totalMonth      = v(3, 0);
  const avgDurData      = v(4, []);
  const finesData       = v(5, []);
  const overdueList     = v(6, []);
  const dailyTrend      = v(7, []);

  return {
    active,
    overdue,
    returnRate:    totalMonth ? Math.round((returnedMonth / totalMonth) * 100) : 0,
    avgDuration:   avgDurData[0] ? Math.round(avgDurData[0].avg) : null,
    totalFines:    finesData[0]?.total?.toFixed(2) ?? "0.00",
    overdueList:   (overdueList || []).map((o) => ({
      book:    o.book?.title    ?? "Unknown",
      author:  o.book?.author   ?? "",
      student: o.user?.name     ?? "Unknown",
      id:      o.user?.studentId ?? "",
      dueDate: o.dueDate ? new Date(o.dueDate).toDateString() : "unknown",
    })),
    dailyTrend,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. STUDENT ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getStudentAnalytics() {
  const User = M.User();

  const results = await Promise.allSettled([
    User.countDocuments({ role: "student", createdAt: { $gte: startOf("month") } }),
    User.countDocuments({ role: "student", status: "suspended" }),
    User.countDocuments({ role: "student", status: "unverified" }),
    User.countDocuments({ role: "student", status: "active" }),

    // Top students by visits
    M.Reservation().aggregate([
      { $match: { createdAt: { $gte: startOf("month") } } },
      { $group: { _id: "$user", visits: { $sum: 1 } } },
      { $sort: { visits: -1 } },
      { $limit: 10 },
      { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "u" } },
      { $unwind: "$u" },
      { $project: { name: "$u.name", studentId: "$u.studentId", department: "$u.department", visits: 1, _id: 0 } },
    ]),

    // By department
    User.aggregate([
      { $match: { role: "student" } },
      { $group: { _id: "$department", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $project: { dept: "$_id", count: 1, _id: 0 } },
    ]),

    // Weekly registrations (last 8 weeks)
    User.aggregate([
      { $match: { role: "student", createdAt: { $gte: daysAgo(56) } } },
      { $group: { _id: { $week: "$createdAt" }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),

    // Inactive (no activity in 30 days)
    User.countDocuments({
      role: "student",
      status: "active",
      lastActive: { $lt: daysAgo(30) },
    }),
  ]);

  const v = (i, fb = null) => results[i].status === "fulfilled" ? results[i].value : fb;

  return {
    newThisMonth:  v(0, 0),
    suspended:     v(1, 0),
    unverified:    v(2, 0),
    totalActive:   v(3, 0),
    topStudents:   v(4, []),
    byDepartment:  v(5, []),
    weeklyTrend:   v(6, []),
    inactive30Days:v(7, 0),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. DEPARTMENT ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getDepartmentAnalytics() {
  const results = await Promise.allSettled([
    M.Reservation().aggregate([
      { $match: { createdAt: { $gte: startOf("month") } } },
      { $lookup: { from: "users", localField: "user", foreignField: "_id", as: "u" } },
      { $unwind: "$u" },
      { $group: { _id: "$u.department", visits: { $sum: 1 } } },
      { $sort: { visits: -1 } },
    ]),

    // Dept with most borrows
    M.Borrow().aggregate([
      { $match: { createdAt: { $gte: startOf("month") } } },
      { $lookup: { from: "users", localField: "user", foreignField: "_id", as: "u" } },
      { $unwind: "$u" },
      { $group: { _id: "$u.department", borrows: { $sum: 1 } } },
      { $sort: { borrows: -1 } },
    ]),
  ]);

  const visits  = results[0].status === "fulfilled" ? results[0].value : [];
  const borrows = results[1].status === "fulfilled" ? results[1].value : [];

  const total   = visits.reduce((s, d) => s + d.visits, 0);
  const visitMap = Object.fromEntries(visits.map((d) => [d._id, d.visits]));
  const borrowMap = Object.fromEntries(borrows.map((d) => [d._id, d.borrows]));
  const allDepts = [...new Set([...Object.keys(visitMap), ...Object.keys(borrowMap)])];

  return allDepts.map((dept) => ({
    name:       dept || "Unknown",
    visits:     visitMap[dept]  ?? 0,
    borrows:    borrowMap[dept] ?? 0,
    percentage: total ? Math.round(((visitMap[dept] ?? 0) / total) * 100) : 0,
  })).sort((a, b) => b.visits - a.visits);
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. ZONE / SEAT ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
export async function getSeatAnalytics() {
  const SeatModel = safeModel("Seat");

  const results = await Promise.allSettled([
    // Reservations per zone (this month)
    M.Reservation().aggregate([
      { $match: { createdAt: { $gte: startOf("month") } } },
      { $group: { _id: "$zone", reservations: { $sum: 1 }, noShows: {
        $sum: { $cond: [{ $eq: ["$status","no_show"] }, 1, 0] },
      }}},
      { $sort: { reservations: -1 } },
    ]),

    // Top 10 individual seats
    M.Reservation().aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) } } },
      { $group: { _id: { seat: "$seatNumber", zone: "$zone" }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
      { $project: { seat: "$_id.seat", zone: "$_id.zone", count: 1, _id: 0 } },
    ]),

    // Peak hour per zone
    M.Reservation().aggregate([
      { $match: { createdAt: { $gte: daysAgo(30) } } },
      { $group: { _id: { zone: "$zone", hour: { $hour: "$startTime" } }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),

    SeatModel ? SeatModel.countDocuments() : Promise.resolve(null),
    SeatModel ? SeatModel.countDocuments({ status: "available" }) : Promise.resolve(null),
  ]);

  const v = (i, fb = null) => results[i].status === "fulfilled" ? results[i].value : fb;

  return {
    byZone:       v(0, []),
    topSeats:     v(1, []),
    peakByZone:   v(2, []),
    totalSeats:   v(3),
    availSeats:   v(4),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. GROWTH TRENDS
// ─────────────────────────────────────────────────────────────────────────────
export async function getGrowthAnalytics() {
  const results = await Promise.allSettled([
    // Monthly new users (last 6 months)
    M.User().aggregate([
      { $match: { createdAt: { $gte: daysAgo(180) } } },
      { $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          count: { $sum: 1 },
      }},
      { $sort: { _id: 1 } },
    ]),

    // Monthly reservations (last 6 months)
    M.Reservation().aggregate([
      { $match: { createdAt: { $gte: daysAgo(180) } } },
      { $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          count: { $sum: 1 },
      }},
      { $sort: { _id: 1 } },
    ]),

    // Monthly borrows (last 6 months)
    M.Borrow().aggregate([
      { $match: { createdAt: { $gte: daysAgo(180) } } },
      { $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          count: { $sum: 1 },
      }},
      { $sort: { _id: 1 } },
    ]),
  ]);

  const v = (i, fb = []) => results[i].status === "fulfilled" ? results[i].value : fb;

  return {
    monthlyUsers:        v(0),
    monthlyReservations: v(1),
    monthlyBorrows:      v(2),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// ORCHESTRATOR
// ─────────────────────────────────────────────────────────────────────────────
const INTENT_MAP = {
  dashboard_analytics:    getDashboardAnalytics,
  reservation_analytics:  getReservationAnalytics,
  book_analytics:         getBookAnalytics,
  borrow_analytics:       getBorrowAnalytics,
  student_analytics:      getStudentAnalytics,
  department_analytics:   getDepartmentAnalytics,
  seat_analytics:         getSeatAnalytics,
  growth_analytics:       getGrowthAnalytics,
  data_coverage:          getDataCoverage,
};

export async function fetchAnalyticsForIntents(intents = []) {
  const uniqueIntents = [...new Set(intents)];
  const tasks   = {};
  const keyMap  = {};

  for (const intent of uniqueIntents) {
    const fn = INTENT_MAP[intent];
    if (fn) {
      const key = intent.replace("_analytics", "").replace("_", "") || intent;
      tasks[key]  = fn();
      keyMap[key] = intent;
    }
  }

  const keys    = Object.keys(tasks);
  const results = await Promise.allSettled(Object.values(tasks));

  const analyticsData = {};
  keys.forEach((key, i) => {
    if (results[i].status === "fulfilled") {
      analyticsData[key] = results[i].value;
    } else {
      console.error(`[analyticsEngine] Failed [${key}]:`, results[i].reason?.message);
      analyticsData[key] = null;
    }
  });

  return analyticsData;
}