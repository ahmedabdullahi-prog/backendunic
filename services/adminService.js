import User from "../model/User.js";
import AuditLog from "../model/AuditLog.js";
import Role from "../model/userrole.js";
import Seat from "../model/Seat.js";
import Book from "../model/Book.js";
import Reservation from "../model/Reservation.js";   // seat reservations
import Borrow from "../model/Borrow.js";               // book holds/checkouts (there is no BookReservation model)
import Registry from "../model/Registry.js";           // formerly UniversityStudent — now the shared registry
import ReservationLog from "../model/ReservationLog.js";
import Exam from "../model/Exam.js";
import Meeting from "../model/Meeting.js";
import { getOnlineUsersCount } from "./OnlineUser.js";
import { verifyQrTokenSignature } from "./reservation.service.js";
import bcrypt from "bcryptjs";
import { uploadCoverImage, uploadEbookFile, deleteCloudinaryResource } from "../utils/cloudinaryFiles.js";
import {
  getReservationTrend,
  getReservationStatusBreakdown,
  getTopReservedBooks,
  getPeakHoursData,
  getZoneData,
  getPendingSeatApprovals,
  getExtendedDashboardStats,
} from "./analyticsService.js";

/** Fixed system roles — no custom roles allowed */
export const FIXED_ROLES = ["student", "teacher", "admin", "librarian"];

/** Feature keys that can be toggled per-user (overrides) */
export const USER_FEATURE_KEYS = [
  "reservation.create",
  "reservation.reschedule",
  "reservation.cancel",
  "book.borrow",
  "exam.take",
  "lab.access",
  "qr.scan",
];

const escapeRegex = (s = "") => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ✅ FIX: .lean() docs only have `_id`, but every list page (Users, Seats,
// Books, Registry, Book reservations, Audit logs) navigates/keys off
// `row.id`. That made `row.id` undefined everywhere, so clicking into a
// detail page literally requested `/admin/users/undefined` — which is
// exactly the CastError you hit. Normalizing `id` here fixes it for every
// model that goes through `paginate`, not just users.
const withId = (doc) => ({ id: String(doc._id), ...doc });

// ✅ Defensive guard for any "get by id" lookup — turns a raw Mongoose
// CastError (ugly 500 + stack trace) into a clean 400 when the frontend
// ever sends a missing/malformed id again.
const isValidObjectId = (id) => typeof id === "string" && /^[a-f\d]{24}$/i.test(id);
const assertValidObjectId = (id, label = "id") => {
  if (!isValidObjectId(id)) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
};

const paginate = async (Model, filter, { page = 1, limit = 10, sortBy = "createdAt", sortDir = "desc" } = {}) => {
  const skip = (Number(page) - 1) * Number(limit);
  const sort = { [sortBy]: sortDir === "asc" ? 1 : -1 };
  const [data, total] = await Promise.all([
    Model.find(filter).sort(sort).skip(skip).limit(Number(limit)).lean(),
    Model.countDocuments(filter),
  ]);
  return {
    data: data.map(withId),
    pagination: { page: Number(page), limit: Number(limit), total, totalPages: Math.ceil(total / limit) || 1 },
  };
};

export const buildBookListQuery = (query = {}) => {
  const page = Number(query.page || 1);
  const limit = Number(query.limit || 10);
  const search = String(query.search || "").trim();
  const format = query.format;
  const status = query.status;
  const category = query.category;
  const sortBy = query.sortBy || "createdAt";
  const sortDir = query.sortDir === "asc" ? "asc" : "desc";

  const filter = {};

  if (search) {
    filter.$or = [
      { title: new RegExp(escapeRegex(search), "i") },
      { author: new RegExp(escapeRegex(search), "i") },
      { isbn: new RegExp(escapeRegex(search), "i") },
      { category: new RegExp(escapeRegex(search), "i") },
    ];
  }

  if (format && format !== "all") filter.format = format;
  if (status && status !== "all") filter.status = status;
  if (category && category !== "all") filter.category = category;

  return {
    filter,
    pagination: { page, limit },
    sort: { [sortBy]: sortDir === "asc" ? 1 : -1 },
  };
};

// ─── Dashboard ──────────────────────────────────────────────────────────────
export const getDashboard = async () => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const [
    totalStudents,
    verifiedStudents,
    totalSeats,
    occupiedSeats,
    totalBooks,
    borrowedBooks,
    overdueBooks,
    reservationsToday,
    pendingApprovals,
    recentActivity,
    activeTodayUsersResult,
    lineData,
    statusBreakdown,
    topBooks,
    peakData,
    zoneData,
    leaderStats,
  ] = await Promise.all([
    User.countDocuments({ role: "student" }),
    User.countDocuments({ role: "student", emailVerified: true }),
    Seat.countDocuments({}),
    Seat.countDocuments({ status: "occupied" }),
    Book.countDocuments({}),
    Borrow.countDocuments({ status: "active" }),
    Borrow.countDocuments({ status: "overdue" }),

    Reservation.countDocuments({
      createdAt: { $gte: startOfToday },
    }),

    // ✅ FIX: pending approvals = people waiting on a seat booking
    // (Reservation.status === "pending"), not book borrow requests
    getPendingSeatApprovals(10),

    AuditLog.find()
      .sort({ createdAt: -1 })
      .limit(15)
      .populate("userId", "name")
      .populate("performedBy", "name")
      .lean(),

    // ✅ ACTIVE TODAY USERS
    AuditLog.aggregate([
      {
        $match: {
          createdAt: { $gte: startOfToday },
        },
      },
      {
        $group: {
          _id: "$userId",
        },
      },
      {
        $count: "activeUsers",
      },
    ]),

    // ✅ FIX: real 14-day trend instead of []
    getReservationTrend(),
    // ✅ FIX: real seat/book status breakdown instead of {}
    getReservationStatusBreakdown(),
    // ✅ FIX: real top-borrowed books instead of []
    getTopReservedBooks(5),
    // ✅ FIX: real peak-hours data instead of []
    getPeakHoursData(),
    // ✅ FIX: real zone breakdown instead of []
    getZoneData(),
    // ✅ FIX: source for mostUsedSeat / mostActiveStudent / mostBorrowedBook / mostPopularZone
    getExtendedDashboardStats(),
  ]);

  const availableSeats = totalSeats - occupiedSeats;

  // ✅ FIX: extract value safely
  const activeTodayUsers =
    activeTodayUsersResult?.[0]?.activeUsers || 0;

  return {
    stats: {
      totalStudents,
      activeTodayUsers, // ✅ NOW CORRECT
      verifiedStudents,
      onlineUsers: getOnlineUsersCount(),
      totalSeats,
      availableSeats,
      occupiedSeats,
      reservationsToday,
      totalBooks,
      borrowedBooks,
      overdueBooks,
      noShowToday: await Reservation.countDocuments({
        status: "no_show",
        createdAt: { $gte: startOfToday },
      }),

      // ✅ FIX: these were missing entirely — QuickAnalyticsCards reads them
      // directly off `stats`, so onlineUsers was the only card with data.
      mostUsedSeat: leaderStats.mostUsedSeat,
      mostActiveStudent: leaderStats.mostActiveStudent,
      mostBorrowedBook: leaderStats.mostBorrowedBook,
      mostPopularZone: leaderStats.mostPopularZone,
    },

    lineData,
    statusBreakdown,
    topBooks,

    // getPendingSeatApprovals() already returns the exact shape the frontend
    // (AdminDashboardPage → pendingApprovals list) expects:
    // { id, book, student, studentFullName, studentId, requestedAt }
    // "book" here holds "Seat {seatNumber}" since these are seat bookings.
    pendingApprovals,

    recentActivity,
    peakData,
    zoneData,
  };
};

// ─── Analytics (powers /admin/analytics → AnalyticsPage.jsx) ───────────────
//
// ✅ FIX: this used to delegate to getReservationAnalytics(period), which
// returns a totally different shape ({ trend, statusBreakdown, peakHours,
// zoneBreakdown: [] }) than what AnalyticsPage.jsx actually reads
// ({ totalUsers, totalReservations, activeToday, peakHour,
//    reservationsOverTime, zoneBreakdown, topSeats, topStudents, heatmap,
//    morningVsAfternoon }). That mismatch — plus the controller wrapping
// the result as { success, analytics } instead of { success, data } — is
// why every chart rendered as 0/empty even with real data in Mongo.
//
// This version is self-contained (same real aggregations you already had
// working in the standalone analytics controller) so there is exactly ONE
// source of truth for this endpoint's shape, and it matches the frontend
// field-for-field. Make sure your route/controller calls this with
// `sendSuccess(res, result)` (i.e. `{ success: true, data: result }`) —
// NOT `res.json({ success: true, analytics: result })`.
export const getAnalytics = async () => {
  const now = new Date();
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);

  // ── KPIs ────────────────────────────────────────────────────────────────
  const [totalUsers, totalReservations, activeToday] = await Promise.all([
    User.countDocuments({ role: "student" }),
    Reservation.countDocuments(),
    Reservation.countDocuments({
      status: { $in: ["active", "pending"] },
      startTime: { $lte: todayEnd },
      endTime: { $gte: todayStart },
    }),
  ]);

  // ── Peak hour ──────────────────────────────────────────────────────────
  const peakHourAgg = await Reservation.aggregate([
    { $project: { hour: { $hour: "$startTime" } } },
    { $group: { _id: "$hour", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 1 },
  ]);
  const peakHour = peakHourAgg[0]
    ? `${peakHourAgg[0]._id > 12 ? peakHourAgg[0]._id - 12 : peakHourAgg[0]._id}${peakHourAgg[0]._id >= 12 ? "PM" : "AM"}`
    : "—";

  // ── Reservations over last 14 days ────────────────────────────────────
  const fourteenDaysAgo = new Date(now); fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
  const resOverTimeAgg = await Reservation.aggregate([
    { $match: { createdAt: { $gte: fourteenDaysAgo } } },
    {
      $group: {
        _id: { $dateToString: { format: "%m/%d", date: "$createdAt" } },
        count: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ]);
  const reservationsOverTime = resOverTimeAgg.map((r) => ({ date: r._id, count: r.count }));

  // ── Zone breakdown ────────────────────────────────────────────────────
  const zoneAgg = await Reservation.aggregate([
    { $lookup: { from: "seats", localField: "seat", foreignField: "_id", as: "seatDoc" } },
    { $unwind: "$seatDoc" },
    { $group: { _id: "$seatDoc.zone", value: { $sum: 1 } } },
  ]);
  const zoneLabels = { general: "General", girls_only: "Girls Only" };
  const zoneBreakdown = zoneAgg.map((z) => ({ name: zoneLabels[z._id] || z._id, value: z.value }));

  // ── Top seats ─────────────────────────────────────────────────────────
  const topSeatsAgg = await Reservation.aggregate([
    { $group: { _id: "$seat", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 8 },
    { $lookup: { from: "seats", localField: "_id", foreignField: "_id", as: "seatDoc" } },
    { $unwind: "$seatDoc" },
    { $project: { seatNumber: "$seatDoc.seatNumber", count: 1 } },
  ]);
  const topSeats = topSeatsAgg.map((s) => ({ seatNumber: s.seatNumber, count: s.count }));

  // ── Top students ──────────────────────────────────────────────────────
  const topStudents = await Reservation.aggregate([
    { $group: { _id: "$user", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 7 },
    { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "userDoc" } },
    { $unwind: "$userDoc" },
    {
      $project: {
        fullName: "$userDoc.fullName",
        email: "$userDoc.email",
        studentId: "$userDoc.studentId",
        count: 1,
      },
    },
  ]);

  // ── Heatmap (day × hour) 7 days × 10 hours (7AM-5PM) ────────────────────
  const heatmapAgg = await Reservation.aggregate([
    {
      $project: {
        dayOfWeek: { $subtract: [{ $dayOfWeek: "$startTime" }, 2] }, // Mon=0
        hour: { $subtract: [{ $hour: "$startTime" }, 7] },       // 7AM=0
      },
    },
    { $match: { dayOfWeek: { $gte: 0, $lte: 6 }, hour: { $gte: 0, $lte: 9 } } },
    { $group: { _id: { day: "$dayOfWeek", hour: "$hour" }, count: { $sum: 1 } } },
  ]);
  const heatmap = Array.from({ length: 7 }, (_, day) => ({
    values: Array.from({ length: 10 }, (__, hour) => {
      const found = heatmapAgg.find((h) => h._id.day === day && h._id.hour === hour);
      return found?.count ?? 0;
    }),
  }));

  // ── Morning vs afternoon (last 7 days) ──────────────────────────────────
  const sevenDaysAgo = new Date(now); sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  const mvAfternoonAgg = await Reservation.aggregate([
    { $match: { createdAt: { $gte: sevenDaysAgo } } },
    {
      $project: {
        dayOfWeek: { $dayOfWeek: "$startTime" },
        isMorning: { $lt: [{ $hour: "$startTime" }, 12] },
      },
    },
    { $group: { _id: { dayOfWeek: "$dayOfWeek", isMorning: "$isMorning" }, count: { $sum: 1 } } },
  ]);
  const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const mvMap = {};
  for (const r of mvAfternoonAgg) {
    const label = DAY_LABELS[(r._id.dayOfWeek || 1) - 1] || "Unknown";
    if (!mvMap[label]) mvMap[label] = { label, morning: 0, afternoon: 0 };
    if (r._id.isMorning) mvMap[label].morning += r.count;
    else mvMap[label].afternoon += r.count;
  }
  const morningVsAfternoon = Object.values(mvMap);

  // ── Library / books / borrows / exams / collaboration ────────────────────
  const [
    totalBooks,
    activeBorrows,
    overdueBorrows,
    totalCheckIns,
    checkInsToday,
    totalExams,
    totalMeetings,
    topBorrowersAgg,
    topVisitorsAgg,
  ] = await Promise.all([
    Book.countDocuments({}),
    Borrow.countDocuments({ status: { $in: ["active", "overdue"] } }),
    Borrow.countDocuments({ status: "overdue" }),
    Reservation.countDocuments({ checkedInAt: { $exists: true, $ne: null } }),
    Reservation.countDocuments({ checkedInAt: { $gte: todayStart } }),
    Exam.countDocuments({}).catch(() => 0),
    Meeting.countDocuments({}).catch(() => 0),
    Borrow.aggregate([
      { $match: { status: { $in: ["active", "returned", "overdue", "lost"] } } },
      { $group: { _id: "$borrower", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 7 },
      { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "userDoc" } },
      { $unwind: "$userDoc" },
      {
        $project: {
          fullName: { $ifNull: ["$userDoc.fullName", "$userDoc.name"] },
          email: "$userDoc.email",
          studentId: "$userDoc.studentId",
          count: 1,
        },
      },
    ]).catch(() => []),
    Reservation.aggregate([
      { $match: { checkedInAt: { $exists: true, $ne: null } } },
      { $group: { _id: "$user", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 7 },
      { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "userDoc" } },
      { $unwind: "$userDoc" },
      {
        $project: {
          fullName: { $ifNull: ["$userDoc.fullName", "$userDoc.name"] },
          email: "$userDoc.email",
          studentId: "$userDoc.studentId",
          count: 1,
        },
      },
    ]).catch(() => []),
  ]);

  return {
    totalUsers,
    totalReservations,
    activeToday,
    peakHour,
    reservationsOverTime,
    zoneBreakdown,
    topSeats,
    topStudents,
    heatmap,
    morningVsAfternoon,
    // Extended e-library analytics
    totalBooks,
    activeBorrows,
    overdueBorrows,
    totalCheckIns,
    checkInsToday,
    totalExams,
    totalMeetings,
    topBorrowers: topBorrowersAgg,
    topVisitors: topVisitorsAgg,
  };
};

// ─── Users ──────────────────────────────────────────────────────────────────
export const listUsers = async (query) => {
  const { search, role, status, page = 1, limit = 10 } = query;
  const filter = {};
  if (role && role !== "all") filter.role = role;
  if (status && status !== "all") filter.$or = [{ status }, { accountStatus: status }];
  if (search) {
    const re = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ name: re }, { fullName: re }, { email: re }];
  }
  const result = await paginate(User, filter, { page, limit });
  const stats = {
    total: await User.countDocuments({}),
    active: await User.countDocuments({ $or: [{ status: "active" }, { accountStatus: "active" }] }),
  };
  return { ...result, stats };
};

export const getUserById = async (id) => {
  assertValidObjectId(id, "user id");

  const user = await User.findById(id)
    .select("-refreshTokens -lockUntil -verificationOTP -verificationOTPExpires -passwordResetOTP -passwordResetOTPExpires")
    .populate("registryId", "fullName universityId semester gender department role isClaimed")
    .lean();
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });

  const [totalReservations, activeReservations, cancelledReservations, noShows, auditLogs] =
    await Promise.all([
      Reservation.countDocuments({ user: id }),
      Reservation.countDocuments({ user: id, status: "active" }),
      Reservation.countDocuments({ user: id, status: "cancelled" }),
      Reservation.countDocuments({ user: id, status: "no_show" }),
      AuditLog.find({ userId: id })
        .sort({ createdAt: -1 })
        .limit(30)
        .populate("performedBy", "name")
        .lean(),
    ]);

  const { registryId, ...userDoc } = user;

  return {
    user: withId(userDoc),
    registry: registryId || null,
    analytics: { totalReservations, activeReservations, cancelledReservations, noShows },
    auditLogs,
  };
};

export const createUser = async (payload) => {
  if (payload.fullName && !payload.name) payload.name = payload.fullName;
  if (payload.universityVerified !== undefined) payload.isUniversityVerified = payload.universityVerified;

  const user = new User(payload);
  await user.save();
  return user;
};

export const updateUser = async (id, payload) => {
  if (payload.fullName && !payload.name) payload.name = payload.fullName;
  if (payload.universityVerified !== undefined) payload.isUniversityVerified = payload.universityVerified;

  if (payload.password) {
    payload.password = await bcrypt.hash(payload.password, 12);
  }

  const user = await User.findByIdAndUpdate(id, payload, { returnDocument: "after", runValidators: true });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return user;
};

// requestingAdminId lets the controller block self-modification
export const updateUserRole = async (id, role, requestingAdminId) => {
  if (String(id) === String(requestingAdminId)) {
    throw Object.assign(new Error("You cannot change your own role."), { statusCode: 403 });
  }
  const clean = String(role || "").toLowerCase().trim();
  if (!FIXED_ROLES.includes(clean)) {
    throw Object.assign(
      new Error(`Invalid role. Allowed roles: ${FIXED_ROLES.join(", ")}`),
      { statusCode: 400 }
    );
  }
  const validRole = await Role.findOne({ name: clean });
  if (!validRole) throw Object.assign(new Error("Invalid role"), { statusCode: 400 });

  const user = await User.findByIdAndUpdate(id, { role: clean }, { returnDocument: "after" });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return user;
};

/** Update per-user feature locks (permissionOverrides) */
export const updateUserPermissionOverrides = async (id, overrides = {}) => {
  assertValidObjectId(id, "user id");
  const user = await User.findById(id);
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });

  const next = user.permissionOverrides instanceof Map
    ? new Map(user.permissionOverrides)
    : new Map(Object.entries(user.permissionOverrides || {}));

  for (const [key, value] of Object.entries(overrides)) {
    if (!USER_FEATURE_KEYS.includes(key)) continue;
    if (value === null || value === undefined) next.delete(key);
    else next.set(key, Boolean(value));
  }

  user.permissionOverrides = next;
  await user.save();
  return user;
};

export const updateUserStatus = async (id, status, requestingAdminId, reason) => {
  if (String(id) === String(requestingAdminId)) {
    throw Object.assign(new Error("You cannot change your own account status."), { statusCode: 403 });
  }
  const user = await User.findByIdAndUpdate(
    id,
    { accountStatus: status, status, statusReason: reason || undefined },
    { returnDocument: "after" }
  );
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return user;
};

export const updateUserUniversityVerification = async (id, universityVerified) => {
  const user = await User.findByIdAndUpdate(id, { isUniversityVerified: !!universityVerified }, { returnDocument: "after" });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return user;
};

export const bulkUpdateUsers = async ({ ids, action, value }, requestingAdminId) => {
  const targetIds = (ids || []).filter((id) => String(id) !== String(requestingAdminId));
  switch (action) {
    case "softDelete":
      return User.updateMany({ _id: { $in: targetIds } }, { accountStatus: "banned", status: "banned" });
    case "activate":
      return User.updateMany({ _id: { $in: targetIds } }, { accountStatus: "active", status: "active" });
    default:
      throw Object.assign(new Error(`Unknown bulk action: ${action}`), { statusCode: 400 });
  }
};

export const deleteUser = async (id, requestingAdminId) => {
  if (String(id) === String(requestingAdminId)) {
    throw Object.assign(new Error("You cannot delete your own account."), { statusCode: 403 });
  }
  const user = await User.findByIdAndDelete(id);
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return user;
};

export const getUserAuditLogs = async (id) =>
  AuditLog.find({ userId: id }).sort({ createdAt: -1 }).populate("performedBy", "name").lean();

// ─── University Students (now backed by the shared Registry model) ─────────
// NOTE: Registry has no `status` or `faculty` field, and `role` is the only
// student/teacher distinguisher (enum: "student" | "teacher"), so those old
// UniversityStudent-shaped filters/fields are dropped or remapped below.
export const listUniversityStudents = async (query) => {
  const {
    search,
    semester,
    gender,
    role,
    status,
    isClaimed,
    department,
    page = 1,
    limit = 10,
    sortBy = "createdAt",
    sortDir = "desc",
  } = query;
  const filter = {};
  if (semester && semester !== "all") filter.semester = Number(semester);
  if (gender && gender !== "all") filter.gender = gender.toLowerCase(); // schema enum is lowercase
  if (role && role !== "all") filter.role = role; // "student" | "teacher"
  if (status && status !== "all") filter.status = status;
  if (isClaimed && isClaimed !== "all") filter.isClaimed = isClaimed === "true";
  if (department) filter.department = new RegExp(escapeRegex(department), "i");
  if (search) {
    const re = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ fullName: re }, { universityId: re }];
  }

  const skip = (Number(page) - 1) * Number(limit);
  const sort = { [sortBy]: sortDir === "asc" ? 1 : -1 };
  const [data, total] = await Promise.all([
    Registry.find(filter)
      .populate("claimedBy", "fullName email")
      .sort(sort)
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    Registry.countDocuments(filter),
  ]);

  const result = {
    data: data.map(withId),
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };

  const [totalCount, claimed, students, teachers] = await Promise.all([
    Registry.countDocuments({}),
    Registry.countDocuments({ isClaimed: true }),
    Registry.countDocuments({ role: "student" }),
    Registry.countDocuments({ role: "teacher" }),
  ]);

  return {
    ...result,
    stats: { total: totalCount, claimed, unclaimed: totalCount - claimed, students, teachers },
  };
};

// Admin-created registry rows still need a registry password (required, hashed
// by the model's pre-save hook) — caller must supply one if not provided here.
export const createUniversityStudent = (data) => Registry.create(data);

export const updateUniversityStudent = async (id, data) => {
  // Block direct edits to claim state through this endpoint — use unlinkRegistry instead.
  const { isClaimed, claimedBy, ...safeData } = data;
  const row = await Registry.findByIdAndUpdate(id, safeData, { returnDocument: "after", runValidators: true });
  if (!row) throw Object.assign(new Error("Record not found"), { statusCode: 404 });
  return row;
};

export const deleteUniversityStudent = async (id) => {
  const row = await Registry.findByIdAndDelete(id);
  if (!row) throw Object.assign(new Error("Record not found"), { statusCode: 404 });
  return row;
};

export const bulkUpdateUniversityStudents = async ({ ids, action, value }) => {
  switch (action) {
    case "delete":
      return Registry.deleteMany({ _id: { $in: ids } });
    case "markClaimed":
      // Forcing isClaimed=true without a claimedBy user is generally unsafe;
      // only support force-UNclaiming in bulk (frees the ID up again).
      if (value) {
        throw Object.assign(new Error("Bulk-claiming requires a target user — use unlinkRegistry to reverse a claim instead."), { statusCode: 400 });
      }
      return Registry.updateMany({ _id: { $in: ids } }, { isClaimed: false, claimedBy: null });
    default:
      throw Object.assign(new Error(`Unknown bulk action: ${action}`), { statusCode: 400 });
  }
};

// ─── Reservations (seat) ───────────────────────────────────────────────────
export const listReservations = async (query) => {
  const {
    page = 1,
    limit = 10,
    status,
    zone,
    date = "all",
    search = "",
    sortBy = "startTime",
    sortDir = "desc",
  } = query;

  const filter = {};
  if (status && status !== "all") filter.status = status;

  // Date window: today | week (last 7 days) | all
  if (date === "today") {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(); end.setHours(23, 59, 59, 999);
    filter.startTime = { $gte: start, $lte: end };
  } else if (date === "week") {
    const start = new Date(); start.setDate(start.getDate() - 7); start.setHours(0, 0, 0, 0);
    filter.startTime = { $gte: start };
  }

  // Zone filter via seat ids
  if (zone && zone !== "all") {
    const seatIds = await Seat.find({ zone }).select("_id").lean();
    filter.seat = { $in: seatIds.map((s) => s._id) };
  }

  // Search by student name / email / studentId or seat number
  if (search && String(search).trim()) {
    const re = new RegExp(escapeRegex(String(search).trim()), "i");
    const [matchedUsers, matchedSeats] = await Promise.all([
      User.find({
        $or: [{ fullName: re }, { name: re }, { email: re }, { studentId: re }],
      }).select("_id").lean(),
      Seat.find({ seatNumber: re }).select("_id").lean(),
    ]);
    const userIds = matchedUsers.map((u) => u._id);
    const seatIds = matchedSeats.map((s) => s._id);
    filter.$or = [
      ...(userIds.length ? [{ user: { $in: userIds } }] : []),
      ...(seatIds.length ? [{ seat: { $in: seatIds } }] : []),
    ];
    // If nothing matched, force empty result
    if (!filter.$or.length) filter._id = null;
  }

  const skip = (Number(page) - 1) * Number(limit);
  const sort = { [sortBy]: sortDir === "asc" ? 1 : -1 };

  const [raw, total] = await Promise.all([
    Reservation.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(Number(limit))
      .populate("user", "fullName name email studentId avatar")
      .populate("seat", "seatNumber zone floor")
      .lean(),
    Reservation.countDocuments(filter),
  ]);

  const data = raw.map(withId);
  const stats = {
    total: await Reservation.countDocuments({}),
    active: await Reservation.countDocuments({ status: "active" }),
    pending: await Reservation.countDocuments({ status: "pending" }),
  };

  return {
    data,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      totalPages: Math.ceil(total / Number(limit)) || 1,
    },
    stats,
  };
};

/** Stats for Seat Reservations page cards */
export const getSeatReservationStats = async () => {
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);

  const [todayTotal, activeNow, pending, cancelled, completed] = await Promise.all([
    Reservation.countDocuments({ startTime: { $gte: todayStart, $lte: todayEnd } }),
    Reservation.countDocuments({ status: "active" }),
    Reservation.countDocuments({ status: "pending" }),
    Reservation.countDocuments({ status: "cancelled" }),
    Reservation.countDocuments({ status: "completed" }),
  ]);

  return { todayTotal, activeNow, pending, cancelled, completed };
};

export const getReservationById = async (id) => {
  const r = await Reservation.findById(id).populate("user").populate("seat").lean();
  if (!r) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });
  return r;
};

export const cancelReservation = async (id, reason) => {
  const r = await Reservation.findByIdAndUpdate(
    id,
    { status: "cancelled", cancelReason: reason },
    { returnDocument: "after" }
  ).populate("user", "fullName name email studentId").populate("seat", "seatNumber zone floor");
  if (!r) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });
  return r;
};

export const markNoShow = async (id) => {
  const r = await Reservation.findByIdAndUpdate(
    id,
    { status: "no_show", cancelledAt: new Date(), cancelReason: "no_show" },
    { returnDocument: "after" }
  ).populate("user", "fullName name email studentId").populate("seat", "seatNumber zone floor");
  if (!r) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });

  if (r.seat?._id) {
    await Seat.findByIdAndUpdate(r.seat._id, {
      status: "available",
      isReserved: false,
      currentReservation: null,
    });
  }
  return r;
};

// ── Shared warnings builder for the QR check-in screen ─────────────────────
// The frontend's ReservationCard renders whatever `warnings` the backend
// sends verbatim, so this is the single place that decides what an admin
// should be told about before they tap Check-In/Check-Out.
const buildCheckinWarnings = (r) => {
  const warnings = [];
  const now = new Date();
  const start = new Date(r.startTime);
  const end = new Date(r.endTime);

  if (start.toDateString() !== now.toDateString()) {
    warnings.push("This reservation is not scheduled for today.");
  }
  if (r.status === "cancelled") warnings.push("This reservation was cancelled.");
  if (r.status === "no_show") warnings.push("This reservation was already marked as no-show.");
  if (r.status === "completed") warnings.push("This reservation has already been completed.");
  if (!r.checkedInAt && now > end && ["pending", "active"].includes(r.status)) {
    warnings.push("Session time has already ended — check-in should be treated as an override.");
  }
  if (r.checkedInAt && !r.checkedOutAt && now > end) {
    warnings.push("Session time has ended but the student has not been checked out yet.");
  }
  return warnings;
};

// ✅ FIX: admin check-in never updated the Seat document, so a seat checked
// in by staff kept showing as free/available on every other seat-map view.
// Also now writes a ReservationLog entry so there's an audit trail of which
// admin performed the check-in.
export const adminCheckinReservation = async (id, adminId = null) => {
  assertValidObjectId(id, "reservation id");

  const r = await Reservation.findById(id).populate("seat");
  if (!r) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });
  if (!["pending", "active"].includes(r.status)) {
    throw Object.assign(new Error("Reservation is not in a checkable state"), { statusCode: 400 });
  }
  if (r.checkedInAt) {
    throw Object.assign(new Error("Student is already checked in"), { statusCode: 400 });
  }

  r.checkedInAt = new Date();
  r.status = "active";
  await r.save();

  if (r.seat?._id) {
    await Seat.findByIdAndUpdate(r.seat._id, {
      status: "occupied",
      currentReservation: r._id,
      isReserved: true,
    });
  }

  try {
    await ReservationLog.create({
      user: r.user,
      reservation: r._id,
      seat: r.seat?._id ?? null,
      action: "checkin",
      admin: adminId,
    });
  } catch (err) {
    console.error("ReservationLog write failed (admin checkin):", err.message);
  }

  return r;
};

// ✅ FIX: same issue on the way out — checkout now frees the seat and logs
// the action against the acting admin.
export const adminCheckoutReservation = async (id, adminId = null) => {
  assertValidObjectId(id, "reservation id");

  const r = await Reservation.findById(id).populate("seat");
  if (!r) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });
  if (!r.checkedInAt) {
    throw Object.assign(new Error("Reservation was never checked in"), { statusCode: 400 });
  }
  if (r.checkedOutAt) {
    throw Object.assign(new Error("Student is already checked out"), { statusCode: 400 });
  }

  r.checkedOutAt = new Date();
  r.status = "completed";
  await r.save();

  if (r.seat?._id) {
    await Seat.findByIdAndUpdate(r.seat._id, {
      status: "available",
      currentReservation: null,
      isReserved: false,
    });
  }

  try {
    await ReservationLog.create({
      user: r.user,
      reservation: r._id,
      seat: r.seat?._id ?? null,
      action: "checkout",
      admin: adminId,
    });
  } catch (err) {
    console.error("ReservationLog write failed (admin checkout):", err.message);
  }

  return r;
};

// ✅ FIX: verifies the HMAC signature (from reservationService.js) before
// touching the DB at all — a malformed/forged QR now fails fast with a
// clean 400 instead of falling through to "not found" after a query.
export const lookupReservationByQr = async (qrCode) => {
  const code = String(qrCode || "").trim();
  if (!code) throw Object.assign(new Error("QR code is required"), { statusCode: 400 });

  if (!verifyQrTokenSignature(code)) {
    throw Object.assign(new Error("Invalid or tampered QR code"), { statusCode: 400 });
  }

  const r = await Reservation.findOne({ qrCode: code }).populate("user").populate("seat").lean();
  if (!r) throw Object.assign(new Error("No reservation found for this QR code"), { statusCode: 404 });

  return { reservation: r, warnings: buildCheckinWarnings(r) };
};

// ✅ FIX: removed the dead no-op branch (`.then((rows) => rows)` that found
// nothing and did nothing) and the unbounded full-collection load. A full
// 24-char ObjectId is matched directly (indexed, instant); a short fragment
// (what an admin actually types from the "Booking ID" shown in the UI) is
// matched by suffix, but scoped to TODAY's reservations only — which is
// already the app's own rule (see "Today's reservations only" in the QR
// page's Validation Rules panel) and keeps the in-memory scan small even on
// a large collection.
export const lookupReservationById = async (idFragment) => {
  const frag = String(idFragment || "").trim();
  if (!frag) throw Object.assign(new Error("Reservation ID is required"), { statusCode: 400 });

  let r = null;

  if (isValidObjectId(frag)) {
    r = await Reservation.findById(frag).populate("user").populate("seat").lean();
  }

  if (!r) {
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);
    const suffix = frag.toUpperCase();

    const candidates = await Reservation.find({
      startTime: { $gte: todayStart, $lte: todayEnd },
    }).select("_id").lean();

    const match = candidates.find((c) => String(c._id).toUpperCase().endsWith(suffix));
    if (match) {
      r = await Reservation.findById(match._id).populate("user").populate("seat").lean();
    }
  }

  if (!r) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });
  return { reservation: r, warnings: buildCheckinWarnings(r) };
};

export const getQrStats = async () => {
  const startOfDay = new Date(new Date().setHours(0, 0, 0, 0));
  const checkInsToday = await Reservation.countDocuments({ checkedInAt: { $gte: startOfDay } });
  const lastScan = await Reservation.findOne({ checkedInAt: { $exists: true, $ne: null } })
    .sort({ checkedInAt: -1 })
    .populate("user", "studentId name fullName email")
    .populate("seat", "seatNumber")
    .lean();
  const recentScans = await Reservation.find({ checkedInAt: { $gte: startOfDay } })
    .sort({ checkedInAt: -1 })
    .limit(8)
    .populate("user", "name fullName studentId")
    .populate("seat", "seatNumber")
    .lean();

  return {
    checkInsToday,
    lastScan: lastScan
      ? {
        studentId:
          lastScan.user?.studentId ||
          lastScan.user?.fullName ||
          lastScan.user?.name ||
          lastScan.user?.email ||
          "—",
        seatNumber: lastScan.seat?.seatNumber,
        checkedInAt: lastScan.checkedInAt,
      }
      : null,
    recentScans: recentScans.map((s) => ({
      studentName: s.user?.fullName || s.user?.name || "—",
      seatNumber: s.seat?.seatNumber,
      checkedInAt: s.checkedInAt,
    })),
  };
};

// ─── Seats ──────────────────────────────────────────────────────────────────
export const listSeats = async (query) => {
  const { page = 1, limit = 10, status, zone, search = "", sortBy = "seatNumber", sortDir = "asc" } = query;
  const filter = {};
  if (status && status !== "all") filter.status = status;
  if (zone && zone !== "all") filter.zone = zone;
  if (search && String(search).trim()) {
    const re = new RegExp(escapeRegex(String(search).trim()), "i");
    filter.seatNumber = re;
  }

  const skip = (Number(page) - 1) * Number(limit);
  const sort = { [sortBy]: sortDir === "asc" ? 1 : -1 };

  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);

  const [seats, total] = await Promise.all([
    Seat.find(filter).sort(sort).skip(skip).limit(Number(limit)).lean(),
    Seat.countDocuments(filter),
  ]);

  const seatIds = seats.map((s) => s._id);

  // Total reservations per seat + active slots today
  const [totalAgg, activeTodayAgg] = await Promise.all([
    seatIds.length
      ? Reservation.aggregate([
        { $match: { seat: { $in: seatIds } } },
        { $group: { _id: "$seat", count: { $sum: 1 } } },
      ])
      : [],
    seatIds.length
      ? Reservation.aggregate([
        {
          $match: {
            seat: { $in: seatIds },
            status: { $in: ["pending", "active"] },
            startTime: { $lte: todayEnd },
            endTime: { $gte: todayStart },
          },
        },
        { $group: { _id: "$seat", count: { $sum: 1 } } },
      ])
      : [],
  ]);

  const totalMap = Object.fromEntries(totalAgg.map((r) => [String(r._id), r.count]));
  const activeMap = Object.fromEntries(activeTodayAgg.map((r) => [String(r._id), r.count]));

  const data = seats.map((s) =>
    withId({
      ...s,
      totalReservations: totalMap[String(s._id)] ?? 0,
      activeSlotsToday: activeMap[String(s._id)] ?? 0,
    })
  );

  const stats = {
    total: await Seat.countDocuments({}),
    occupied: await Seat.countDocuments({ status: "occupied" }),
  };

  return {
    data,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      totalPages: Math.ceil(total / Number(limit)) || 1,
    },
    stats,
  };
};

export const createSeat = (data) => Seat.create(data);

export const updateSeat = async (id, data) => {
  const seat = await Seat.findByIdAndUpdate(id, data, { returnDocument: "after", runValidators: true });
  if (!seat) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  return seat;
};

export const deleteSeat = async (id) => {
  const seat = await Seat.findByIdAndDelete(id);
  if (!seat) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  return seat;
};

export const updateSeatStatus = async (id, status) => {
  const seat = await Seat.findByIdAndUpdate(id, { status }, { returnDocument: "after" });
  if (!seat) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  return seat;
};

export const bulkUpdateSeats = async ({ ids, action, value }) => {
  switch (action) {
    case "setStatus":
      return Seat.updateMany({ _id: { $in: ids } }, { status: value });
    case "delete":
      return Seat.deleteMany({ _id: { $in: ids } });
    default:
      throw Object.assign(new Error(`Unknown bulk action: ${action}`), { statusCode: 400 });
  }
};

export const bulkGenerateSeats = async ({ zone, floor, count, prefix = "" }) => {
  const existing = await Seat.countDocuments({ zone });
  const docs = Array.from({ length: count }, (_, i) => ({
    zone,
    floor,
    seatNumber: `${prefix}${existing + i + 1}`,
    status: "available",
  }));
  return Seat.insertMany(docs);
};

export const getSeatTimeline = async (id, date) => {
  const day = date ? new Date(date) : new Date();
  const start = new Date(day.setHours(0, 0, 0, 0));
  const end = new Date(day.setHours(23, 59, 59, 999));
  return Reservation.find({ seat: id, startTime: { $gte: start, $lte: end } })
    .populate("user", "name")
    .sort({ startTime: 1 })
    .lean();
};

// ─── Books ──────────────────────────────────────────────────────────────────
export const listBooks = async (query = {}) => {
  const { filter, pagination, sort } = buildBookListQuery(query);
  const { page, limit } = pagination;
  const skip = (Number(page) - 1) * Number(limit);

  const [data, total] = await Promise.all([
    Book.find(filter).sort(sort).skip(skip).limit(Number(limit)).lean(),
    Book.countDocuments(filter),
  ]);

  const [statsDoc] = await Book.aggregate([
    ...(Object.keys(filter).length ? [{ $match: filter }] : []),
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        physical: { $sum: { $cond: [{ $eq: ["$format", "physical"] }, 1, 0] } },
        ebook: { $sum: { $cond: [{ $eq: ["$format", "ebook"] }, 1, 0] } },
        both: { $sum: { $cond: [{ $eq: ["$format", "both"] }, 1, 0] } },
        active: { $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] } },
        archived: { $sum: { $cond: [{ $eq: ["$status", "archived"] }, 1, 0] } },
      },
    },
  ]);

  return {
    data: data.map(withId),
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      totalPages: Math.ceil(total / Number(limit)) || 1,
    },
    stats: statsDoc ?? {
      total: 0,
      physical: 0,
      ebook: 0,
      both: 0,
      active: 0,
      archived: 0,
    },
  };
};

export const createBook = async (data, files) => {
  if (files?.coverImage?.[0]) {
    const result = await uploadCoverImage(files.coverImage[0].buffer);
    data.coverImage = { url: result.secure_url, publicId: result.public_id };
  }
  if (files?.ebookFile?.[0]) {
    const result = await uploadEbookFile(files.ebookFile[0].buffer);
    data.ebookFile = { publicId: result.public_id, resourceType: result.resource_type };
  }
  return Book.create(data);
};

export const updateBook = async (id, data, files) => {
  const existingBook = await Book.findById(id);
  if (!existingBook) throw Object.assign(new Error("Book not found"), { statusCode: 404 });

  if (files?.coverImage?.[0]) {
    if (existingBook.coverImage?.publicId) {
      await deleteCloudinaryResource(existingBook.coverImage.publicId, "image", "upload");
    }
    const result = await uploadCoverImage(files.coverImage[0].buffer);
    data.coverImage = { url: result.secure_url, publicId: result.public_id };
  }

  if (files?.ebookFile?.[0]) {
    if (existingBook.ebookFile?.publicId) {
      await deleteCloudinaryResource(existingBook.ebookFile.publicId, existingBook.ebookFile.resourceType || "raw", "authenticated");
    }
    const result = await uploadEbookFile(files.ebookFile[0].buffer);
    data.ebookFile = { publicId: result.public_id, resourceType: result.resource_type };
  }

  const book = await Book.findByIdAndUpdate(id, data, { returnDocument: "after", runValidators: true });
  return book;
};

export const deleteBook = async (id) => {
  const book = await Book.findByIdAndDelete(id);
  if (!book) throw Object.assign(new Error("Book not found"), { statusCode: 404 });

  if (book.coverImage?.publicId) {
    await deleteCloudinaryResource(book.coverImage.publicId, "image", "upload");
  }
  if (book.ebookFile?.publicId) {
    await deleteCloudinaryResource(book.ebookFile.publicId, book.ebookFile.resourceType || "raw", "authenticated");
  }

  return book;
};

// ─── Book reservations (Borrow model — there is no BookReservation model) ──
export const listBookReservations = async (query) => {
  const { page = 1, limit = 10, status } = query;
  const filter = {};
  if (status && status !== "all") filter.status = status;
  return paginate(Borrow, filter, { page, limit });
};

export const updateBookReservationStatus = async (id, status) => {
  const r = await Borrow.findByIdAndUpdate(id, { status }, { returnDocument: "after" });
  if (!r) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });
  return r;
};

// ─── Audit logs ─────────────────────────────────────────────────────────────
export const listAuditLogs = async (query) => {
  const { page = 1, limit = 30, action } = query;
  const filter = {};
  if (action && action !== "all") filter.action = action;
  return paginate(AuditLog, filter, { page, limit });
};