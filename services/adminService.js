import User from "../model/User.js";
import AuditLog from "../model/AuditLog.js";
import Role from "../model/userrole.js";
import Seat from "../model/Seat.js";
import Book from "../model/Book.js";
import Reservation from "../model/Reservation.js";   // seat reservations
import Borrow from "../model/Borrow.js";               // book holds/checkouts (there is no BookReservation model)
import Registry from "../model/Registry.js";           // formerly UniversityStudent — now the shared registry
import UniversityStudent from "../model/UniversityStudent.js";
import Teacher from "../model/Teacher.js";
import ReservationLog from "../model/ReservationLog.js";
import { getOfficialNow, officialDateRange, officialTodayRange } from "../utils/officialtime.js";
import { NO_SHOW_MINUTES } from "../utils/reservationPolicy.js";
import { resolveUniversityVerification } from "../utils/universityVerification.js";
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
const serializeReservationStudent = (user, registry = {}) => {
  if (!user) return null;
  return {
    _id: user._id,
    name: user.name || registry.fullName || null,
    fullName: user.fullName || registry.fullName || user.name || null,
    email: user.email || null,
    universityId: user.universityId || registry.universityId || null,
    avatar: user.avatar || null,
    photo: user.photo || null,
    department: user.department || registry.department || null,
    phone: user.phone || null,
    bio: user.bio || null,
  };
};

// ✅ Defensive guard for any "get by id" lookup — turns a raw Mongoose
// CastError (ugly 500 + stack trace) into a clean 400 when the frontend
// ever sends a missing/malformed id again.
const isValidObjectId = (id) => typeof id === "string" && /^[a-f\d]{24}$/i.test(id);
const assertValidObjectId = (id, label = "id") => {
  if (!isValidObjectId(id)) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
};

const AUDITABLE_USER_FIELDS = [
  "fullName",
  "email",
  "universityId",
  "studentId",
  "role",
  "accountStatus",
  "emailVerified",
  "universityVerified",
];
const AUDIT_FIELD_BY_ACTION = {
  role_changed: "role",
  account_suspended: "accountStatus",
  account_banned: "accountStatus",
  account_status_changed: "accountStatus",
  university_verified: "universityVerified",
  university_unverified: "universityVerified",
};

const buildAuditChanges = (before, after, fields = AUDITABLE_USER_FIELDS) =>
  fields
    .filter((field) => (before?.[field] ?? null) !== (after?.[field] ?? null))
    .map((field) => ({
      field,
      from: before?.[field] ?? null,
      to: after?.[field] ?? null,
    }));

const serializeUserAuditLogs = (logs) =>
  logs.map((log) => {
    const rawDetails = log.details || {};
    const fields = new Set(AUDITABLE_USER_FIELDS);
    const changes = Array.isArray(rawDetails.changes)
      ? rawDetails.changes
        .filter((change) => fields.has(change.field))
        .map(({ field, from, to }) => ({ field, from: from ?? null, to: to ?? null }))
      : [];
    const actionField = AUDIT_FIELD_BY_ACTION[log.action];
    if (!changes.length && actionField && ("from" in rawDetails || "to" in rawDetails)) {
      changes.push({
        field: actionField,
        from: rawDetails.from ?? null,
        to: rawDetails.to ?? null,
      });
    }

    const details = {};
    if (changes.length) details.changes = changes;
    for (const field of ["provider", "lastLogin", "deletedAt"]) {
      if (["string", "number"].includes(typeof rawDetails[field]) || rawDetails[field] instanceof Date) {
        details[field] = rawDetails[field];
      }
    }

    return {
      id: String(log._id),
      action: log.action,
      details,
      createdAt: log.createdAt || null,
      performedBy: log.performedBy
        ? {
          id: log.performedBy._id ? String(log.performedBy._id) : null,
          name: log.performedBy.fullName || log.performedBy.name || null,
        }
        : null,
    };
  });

const getSafeUserAuditLogs = async (id) => {
  const logs = await AuditLog.find({ userId: id })
    .sort({ createdAt: -1 })
    .limit(30)
    .populate("performedBy", "name fullName")
    .lean();
  return serializeUserAuditLogs(logs);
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
      { bookIdentifier: new RegExp(escapeRegex(search), "i") },
      { publisher: new RegExp(escapeRegex(search), "i") },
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
export const listUsers = async (query = {}) => {
  const { search = "", role, status, accountStatus, emailVerified, universityVerified } = query;
  const safePage = Math.max(1, Number(query.page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(query.limit) || 10));
  const andFilters = [];
  if (role && role !== "all") andFilters.push({ role });

  const requestedStatus = accountStatus || status;
  if (requestedStatus && requestedStatus !== "all") {
    andFilters.push({ $or: [{ status: requestedStatus }, { accountStatus: requestedStatus }] });
  }

  if (emailVerified === "true" || emailVerified === true) {
    andFilters.push({ $or: [{ emailVerified: true }, { isVerified: true }] });
  } else if (emailVerified === "false" || emailVerified === false) {
    andFilters.push({
      $or: [
        { $and: [{ emailVerified: false }, { isVerified: { $ne: true } }] },
        { $and: [{ isVerified: false }, { emailVerified: { $ne: true } }] },
      ],
    });
  }

  if (universityVerified === "true" || universityVerified === true) {
    andFilters.push({ $or: [{ isUniversityVerified: true }, { universityVerified: true }] });
  } else if (universityVerified === "false" || universityVerified === false) {
    andFilters.push({
      $and: [
        { $or: [{ isUniversityVerified: false }, { universityVerified: false }] },
        { isUniversityVerified: { $ne: true }, universityVerified: { $ne: true } },
      ],
    });
  }

  const normalizedSearch = String(search).trim();
  if (normalizedSearch) {
    const re = new RegExp(escapeRegex(normalizedSearch), "i");
    andFilters.push({
      $or: [
        { name: re },
        { fullName: re },
        { displayName: re },
        { email: re },
        { universityId: re },
        { studentId: re },
      ],
    });
  }

  const filter = andFilters.length ? { $and: andFilters } : {};
  const sortableFields = new Set(["createdAt", "name", "fullName", "email", "role", "status", "accountStatus", "lastLogin"]);
  const sortBy = sortableFields.has(query.sortBy) ? query.sortBy : "createdAt";
  const sort = { [sortBy]: query.sortDir === "asc" ? 1 : -1 };
  const skip = (safePage - 1) * safeLimit;
  const userFields = "_id name fullName displayName email role status accountStatus emailVerified isVerified isUniversityVerified universityVerified universityId studentId avatar photo lastLogin createdAt";

  const [users, total] = await Promise.all([
    User.find(filter).select(userFields).sort(sort).skip(skip).limit(safeLimit).lean(),
    User.countDocuments(filter),
  ]);
  const verificationRows = users.map((user) => {
    const verification = resolveUniversityVerification(user);
    const fullName = user.fullName || user.name || user.displayName || "";
    const universityId = user.universityId || user.studentId || null;
    return withId({
      _id: user._id,
      fullName,
      name: user.name || fullName,
      email: user.email,
      universityId,
      studentId: universityId,
      avatar: user.avatar || user.photo || null,
      role: user.role,
      status: user.status,
      accountStatus: user.accountStatus || user.status || null,
      emailVerified: user.emailVerified ?? user.isVerified ?? null,
      isUniversityVerified: verification,
      universityVerified: verification,
      lastLogin: user.lastLogin || null,
      createdAt: user.createdAt || null,
    });
  });
  const stats = {
    total: await User.countDocuments({}),
    active: await User.countDocuments({ $or: [{ status: "active" }, { accountStatus: "active" }] }),
  };
  return {
    data: verificationRows,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 1,
    },
    stats,
  };
};

export const getUserById = async (id) => {
  assertValidObjectId(id, "user id");

  const user = await User.findById(id)
    .select("_id name fullName displayName email role status accountStatus emailVerified isVerified isUniversityVerified universityVerified universityId studentId registryId department avatar photo provider googleId loginAttempts devices permissionOverrides createdAt updatedAt lastLogin")
    .lean();
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });

  const registryFilters = [];
  if (user.registryId) registryFilters.push({ _id: user.registryId });
  registryFilters.push({ claimedBy: user._id });
  if (resolveUniversityVerification(user) === true && (user.universityId || user.studentId)) {
    registryFilters.push({ universityId: user.universityId || user.studentId });
  }

  const [totalReservations, activeReservations, cancelledReservations, noShows, auditLogs, registryRecord] =
    await Promise.all([
      Reservation.countDocuments({ user: id }),
      Reservation.countDocuments({ user: id, status: "active" }),
      Reservation.countDocuments({ user: id, status: "cancelled" }),
      Reservation.countDocuments({ user: id, status: "no_show" }),
      getSafeUserAuditLogs(id),
      registryFilters.length
        ? Registry.findOne({ $or: registryFilters })
          .select("fullName universityId semester gender department role status")
          .lean()
        : null,
    ]);

  let academicProfile = null;
  if (registryRecord && user.role === "student" && registryRecord.role === "student") {
    academicProfile = await UniversityStudent.findOne({ registryId: registryRecord._id })
      .select("classes enrolledCourses")
      .populate({
        path: "classes",
        select: "classCode semester academicYear section courseId",
        populate: { path: "courseId", select: "courseCode title department" },
      })
      .populate("enrolledCourses", "courseCode title department semester")
      .lean();
  } else if (registryRecord && user.role === "teacher" && registryRecord.role === "teacher") {
    academicProfile = await Teacher.findOne({ registryId: registryRecord._id })
      .select("office specialization qualifications employmentType hireDate courses classes")
      .populate({
        path: "classes",
        select: "classCode semester academicYear section courseId",
        populate: { path: "courseId", select: "courseCode title department" },
      })
      .populate("courses", "courseCode title department semester")
      .lean();
  }

  const { registryId, ...userDoc } = user;
  const universityVerification = resolveUniversityVerification(userDoc);
  const rawPermissionOverrides = userDoc.permissionOverrides;
  const permissionOverrides = rawPermissionOverrides instanceof Map
    ? Object.fromEntries(rawPermissionOverrides)
    : { ...(rawPermissionOverrides || {}) };
  const safeUser = {
    _id: userDoc._id,
    name: userDoc.name || userDoc.fullName || userDoc.displayName || "",
    fullName: userDoc.fullName || userDoc.name || userDoc.displayName || "",
    displayName: userDoc.displayName || null,
    email: userDoc.email || null,
    role: userDoc.role || null,
    status: userDoc.status || null,
    accountStatus: userDoc.accountStatus || userDoc.status || null,
    emailVerified: userDoc.emailVerified ?? userDoc.isVerified ?? null,
    isVerified: userDoc.isVerified ?? userDoc.emailVerified ?? null,
    isUniversityVerified: universityVerification,
    universityVerified: universityVerification,
    universityId: userDoc.universityId || userDoc.studentId || null,
    avatar: userDoc.avatar || userDoc.photo || null,
    photo: userDoc.photo || userDoc.avatar || null,
    department: userDoc.department || null,
    provider: userDoc.provider || null,
    googleId: userDoc.googleId || null,
    loginAttempts: userDoc.loginAttempts ?? 0,
    devices: Array.isArray(userDoc.devices)
      ? userDoc.devices.map(({ deviceId, userAgent, lastActive }) => ({ deviceId, userAgent, lastActive }))
      : [],
    permissionOverrides,
    createdAt: userDoc.createdAt || null,
    updatedAt: userDoc.updatedAt || null,
    lastLogin: userDoc.lastLogin || null,
  };

  const linkedRegistry =
    registryRecord && registryRecord.role === user.role
      ? {
        universityId: registryRecord.universityId || userDoc.universityId || userDoc.studentId || null,
        fullName: registryRecord.fullName || null,
        role: registryRecord.role,
        department: registryRecord.department || userDoc.department || null,
        semester: registryRecord.role === "student" ? registryRecord.semester ?? null : null,
        gender: registryRecord.gender || null,
        status: registryRecord.status || null,
        classes: (academicProfile?.classes || []).filter(Boolean).map((item) => ({
          classCode: item.classCode || null,
          section: item.section || null,
          academicYear: item.academicYear || null,
          semester: item.semester ?? null,
          course: item.courseId
            ? {
              courseCode: item.courseId.courseCode || null,
              title: item.courseId.title || null,
              department: item.courseId.department || null,
            }
            : null,
        })),
        courses: (academicProfile?.enrolledCourses || academicProfile?.courses || [])
          .filter(Boolean)
          .map((course) => ({
            courseCode: course.courseCode || null,
            title: course.title || null,
            department: course.department || null,
            semester: course.semester ?? null,
          })),
        specialization: academicProfile?.specialization || null,
        office: academicProfile?.office || null,
        qualifications: academicProfile?.qualifications || [],
        employmentType: academicProfile?.employmentType || null,
        hireDate: academicProfile?.hireDate || null,
      }
      : null;

  return {
    user: withId(safeUser),
    registry: linkedRegistry,
    analytics: { totalReservations, activeReservations, cancelledReservations, noShows },
    auditLogs,
  };
};

export const createUser = async (payload, performedBy = null) => {
  if (payload.fullName && !payload.name) payload.name = payload.fullName;
  if (payload.universityVerified !== undefined) payload.isUniversityVerified = payload.universityVerified;

  const user = new User(payload);
  await user.save();
  const fullName = user.fullName || user.name || null;
  await AuditLog.create({
    userId: user._id,
    action: "user_created",
    details: {
      changes: [
        { field: "fullName", from: null, to: fullName },
        { field: "email", from: null, to: user.email || null },
        { field: "universityId", from: null, to: user.universityId || null },
        { field: "role", from: null, to: user.role || null },
        { field: "accountStatus", from: null, to: user.accountStatus || user.status || null },
      ],
    },
    performedBy,
  });
  return user;
};

export const updateUser = async (id, payload, performedBy = null) => {
  if (payload.fullName && !payload.name) payload.name = payload.fullName;
  if (payload.universityVerified !== undefined) payload.isUniversityVerified = payload.universityVerified;

  if (payload.password) {
    payload.password = await bcrypt.hash(payload.password, 12);
  }

  const before = await User.findById(id)
    .select("name fullName email universityId studentId role status accountStatus emailVerified isVerified isUniversityVerified universityVerified")
    .lean();
  if (!before) throw Object.assign(new Error("User not found"), { statusCode: 404 });

  const user = await User.findByIdAndUpdate(id, payload, { returnDocument: "after", runValidators: true });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  const changes = buildAuditChanges(
    {
      fullName: before.fullName || before.name || null,
      email: before.email || null,
      universityId: before.universityId || before.studentId || null,
      role: before.role || null,
      accountStatus: before.accountStatus || before.status || null,
      emailVerified: before.emailVerified ?? before.isVerified ?? null,
      universityVerified: resolveUniversityVerification(before),
    },
    {
      fullName: user.fullName || user.name || null,
      email: user.email || null,
      universityId: user.universityId || user.studentId || null,
      role: user.role || null,
      accountStatus: user.accountStatus || user.status || null,
      emailVerified: user.emailVerified ?? user.isVerified ?? null,
      universityVerified: resolveUniversityVerification(user),
    },
  );
  if (changes.length) {
    await AuditLog.create({ userId: user._id, action: "user_updated", details: { changes }, performedBy });
  }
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

  const before = await User.findById(id).select("role librarianPreviousRole").lean();
  if (!before) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  if (clean === "librarian" || before.role === "librarian") {
    throw Object.assign(
      new Error("Manage independent librarian accounts from the Librarians tab."),
      { statusCode: 409 }
    );
  }
  const updates = { role: clean };
  const user = await User.findByIdAndUpdate(id, updates, { returnDocument: "after" });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  const changes = buildAuditChanges({ role: before.role }, { role: user.role }, ["role"]);
  if (changes.length) {
    await AuditLog.create({ userId: user._id, action: "role_changed", details: { changes }, performedBy: requestingAdminId });
  }
  return user;
};

export const setUserLibrarianStatus = async (id, enabled, requestingAdminId) => {
  assertValidObjectId(id, "user id");
  if (typeof enabled !== "boolean") {
    throw Object.assign(new Error("enabled must be a boolean"), { statusCode: 400 });
  }
  if (String(id) === String(requestingAdminId)) {
    throw Object.assign(new Error("You cannot change your own role."), { statusCode: 403 });
  }

  const user = await User.findById(id).select(
    "role librarianPreviousRole status accountStatus"
  );
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });

  const previousRole = user.role;
  if (enabled) {
    throw Object.assign(
      new Error("Librarian accounts must be created independently from the Librarians tab."),
      { statusCode: 409 }
    );
  } else {
    if (user.role !== "librarian") return user;

    let restoredRole = user.librarianPreviousRole;
    if (!["student", "teacher"].includes(restoredRole)) {
      const registry = await Registry.findOne({
        claimedBy: user._id,
        isClaimed: true,
        role: { $in: ["student", "teacher"] },
      }).select("role");
      restoredRole = registry?.role;
    }
    if (!["student", "teacher"].includes(restoredRole)) {
      throw Object.assign(
        new Error("Cannot revoke librarian access without a restorable student or teacher role."),
        { statusCode: 409 }
      );
    }
    user.role = restoredRole;
    user.librarianPreviousRole = null;
  }

  await user.save();
  await AuditLog.create({
    userId: user._id,
    action: enabled ? "librarian_access_granted" : "librarian_access_revoked",
    details: {
      changes: [{ field: "role", from: previousRole, to: user.role }],
    },
    performedBy: requestingAdminId,
  });
  return user;
};

/** Update per-user feature locks (permissionOverrides) */
export const updateUserPermissionOverrides = async (id, overrides = {}, requestingAdminId) => {
  assertValidObjectId(id, "user id");
  const user = await User.findById(id);
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });

  const previous = user.permissionOverrides instanceof Map
    ? new Map(user.permissionOverrides)
    : new Map(Object.entries(user.permissionOverrides || {}));
  const next = new Map(previous);

  for (const [key, value] of Object.entries(overrides)) {
    if (!USER_FEATURE_KEYS.includes(key)) continue;
    if (value === null || value === undefined) next.delete(key);
    else next.set(key, Boolean(value));
  }

  const changedKeys = new Set([...previous.keys(), ...next.keys()]);
  const changes = [...changedKeys]
    .filter((key) => previous.get(key) !== next.get(key) || previous.has(key) !== next.has(key))
    .map((permission) => ({
      permission,
      from: previous.has(permission) ? previous.get(permission) : null,
      to: next.has(permission) ? next.get(permission) : null,
    }));

  user.permissionOverrides = next;
  await user.save();
  if (changes.length) {
    await AuditLog.create({
      userId: user._id,
      action: "user_permission_overrides_updated",
      details: { changes },
      performedBy: requestingAdminId,
    });
  }
  return user;
};

export const updateUserStatus = async (id, status, requestingAdminId, reason) => {
  if (!["active", "suspended", "banned", "pending"].includes(status)) {
    throw Object.assign(new Error("Invalid account status"), { statusCode: 400 });
  }
  if (String(id) === String(requestingAdminId)) {
    throw Object.assign(new Error("You cannot change your own account status."), { statusCode: 403 });
  }
  const before = await User.findById(id).select("status accountStatus").lean();
  if (!before) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  const user = await User.findByIdAndUpdate(
    id,
    { accountStatus: status, status, statusReason: reason || undefined },
    { returnDocument: "after" }
  );
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  const previousStatus = before.accountStatus || before.status || null;
  const nextStatus = user.accountStatus || user.status || null;
  const changes = buildAuditChanges({ accountStatus: previousStatus }, { accountStatus: nextStatus }, ["accountStatus"]);
  if (changes.length) {
    const action = nextStatus === "suspended"
      ? "account_suspended"
      : nextStatus === "banned"
        ? "account_banned"
        : "account_status_changed";
    await AuditLog.create({ userId: user._id, action, details: { changes }, performedBy: requestingAdminId });
  }
  return user;
};

export const updateUserUniversityVerification = async (id, universityVerified, performedBy = null) => {
  const before = await User.findById(id).select("isUniversityVerified universityVerified").lean();
  if (!before) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  const user = await User.findByIdAndUpdate(id, { isUniversityVerified: !!universityVerified }, { returnDocument: "after" });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  const previousValue = resolveUniversityVerification(before);
  const nextValue = resolveUniversityVerification(user);
  const changes = buildAuditChanges(
    { universityVerified: previousValue },
    { universityVerified: nextValue },
    ["universityVerified"],
  );
  if (changes.length) {
    await AuditLog.create({
      userId: user._id,
      action: nextValue ? "university_verified" : "university_unverified",
      details: { changes },
      performedBy,
    });
  }
  return user;
};

export const bulkUpdateUsers = async ({ ids, action, value }, requestingAdminId) => {
  const targetIds = (ids || []).filter((id) => String(id) !== String(requestingAdminId));
  const beforeUsers = await User.find({ _id: { $in: targetIds } })
    .select("_id status accountStatus isUniversityVerified universityVerified")
    .lean();
  let result;
  switch (action) {
    case "softDelete":
      result = await User.updateMany({ _id: { $in: targetIds } }, { accountStatus: "banned", status: "banned" });
      break;
    case "activate":
      result = await User.updateMany({ _id: { $in: targetIds } }, { accountStatus: "active", status: "active" });
      break;
    default:
      throw Object.assign(new Error(`Unknown bulk action: ${action}`), { statusCode: 400 });
  }
  const nextStatus = action === "activate" ? "active" : "banned";
  const statusChanges = beforeUsers
    .map((user) => ({
      userId: user._id,
      from: user.accountStatus || user.status || null,
      to: nextStatus,
    }))
    .filter((change) => change.from !== change.to)
    .map(({ userId, from, to }) => ({
      userId,
      action: to === "banned" ? "account_banned" : "account_status_changed",
      details: { changes: [{ field: "accountStatus", from, to }] },
      performedBy: requestingAdminId,
    }));
  if (statusChanges.length) await AuditLog.insertMany(statusChanges);
  return result;
};

export const deleteUser = async (id, requestingAdminId) => {
  if (String(id) === String(requestingAdminId)) {
    throw Object.assign(new Error("You cannot delete your own account."), { statusCode: 403 });
  }
  const user = await User.findByIdAndDelete(id);
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  await AuditLog.create({
    userId: user._id,
    action: "user_deleted",
    details: { deletedAt: new Date() },
    performedBy: requestingAdminId,
  });
  return user;
};

export const getUserAuditLogs = getSafeUserAuditLogs;

// ─── University Students (now backed by the shared Registry model) ─────────
// Registry has no `faculty` field; its role distinguishes students, teachers,
// and librarian ID records.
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
  if (role && role !== "all") filter.role = role;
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

  // Date window boundaries are expressed in the library's official timezone.
  if (date === "today") {
    const { start, end } = officialTodayRange();
    filter.startTime = { $gte: start, $lt: end };
  } else if (date === "week") {
    const today = officialTodayRange();
    filter.startTime = { $gte: new Date(today.start.getTime() - 6 * 24 * 60 * 60 * 1000), $lt: today.end };
  }

  // Zone filter via seat ids
  if (zone && zone !== "all") {
    const seatIds = await Seat.find({ zone }).select("_id").lean();
    filter.seat = { $in: seatIds.map((s) => s._id) };
  }

  // Search by student name / email / studentId or seat number
  if (search && String(search).trim()) {
    const re = new RegExp(escapeRegex(String(search).trim()), "i");
    const [matchedUsers, matchedSeats, registryMatches] = await Promise.all([
      User.find({
        $or: [{ fullName: re }, { name: re }, { email: re }, { universityId: re }, { studentId: re }],
      }).select("_id").lean(),
      Seat.find({ seatNumber: re }).select("_id").lean(),
      Registry.find({ universityId: re, role: "student", claimedBy: { $ne: null } })
        .select("claimedBy")
        .lean(),
    ]);
    const userIds = [...new Set([
      ...matchedUsers.map((u) => String(u._id)),
      ...registryMatches.map((entry) => String(entry.claimedBy)),
    ])];
    const seatIds = matchedSeats.map((s) => s._id);
    filter.$or = [
      ...(userIds.length ? [{ user: { $in: userIds } }] : []),
      ...(seatIds.length ? [{ seat: { $in: seatIds } }] : []),
    ];
    // If nothing matched, force empty result
    if (!filter.$or.length) filter._id = null;
  }

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 10));
  const sortableFields = new Set(["startTime", "endTime", "status", "createdAt"]);
  const safeSortBy = sortableFields.has(sortBy) ? sortBy : "startTime";
  const skip = (safePage - 1) * safeLimit;
  const sort = { [safeSortBy]: sortDir === "asc" ? 1 : -1 };
  const reservationFields = "_id user seat startTime endTime status createdAt updatedAt checkedInAt checkedOutAt cancelledAt cancellationReason";

  const [raw, total] = await Promise.all([
    Reservation.find(filter)
      .select(reservationFields)
      .sort(sort)
      .skip(skip)
      .limit(safeLimit)
      .populate("user", "fullName name email studentId universityId avatar photo department phone")
      .populate("seat", "seatNumber zone floor")
      .lean(),
    Reservation.countDocuments(filter),
  ]);

  const usersNeedingRegistry = raw
    .map((reservation) => reservation.user)
    .filter((user) => user && (!user.universityId || !user.fullName || !user.department));
  const registryByUserId = new Map();
  if (usersNeedingRegistry.length) {
    const registryRows = await Registry.find({
      claimedBy: { $in: usersNeedingRegistry.map((user) => user._id) },
      role: "student",
    })
      .select("claimedBy universityId fullName department")
      .lean();
    registryRows.forEach((registry) => registryByUserId.set(String(registry.claimedBy), registry));
  }
  const data = raw.map((reservation) => {
    if (reservation.user) {
      const registry = registryByUserId.get(String(reservation.user._id));
      reservation.user = serializeReservationStudent(reservation.user, registry);
    }
    return withId(reservation);
  });
  const stats = {
    total: await Reservation.countDocuments({}),
    active: await Reservation.countDocuments({ status: "active" }),
    pending: await Reservation.countDocuments({ status: "pending" }),
  };

  return {
    data,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 1,
    },
    stats,
  };
};

/** Stats for Seat Reservations page cards */
export const getSeatReservationStats = async () => {
  const { start: todayStart, end: todayEnd } = officialTodayRange();
  const now = getOfficialNow();
  const pendingCutoff = new Date(now.getTime() - NO_SHOW_MINUTES * 60_000);

  const [todayTotal, activeNow, pending, cancelled, completed] = await Promise.all([
    Reservation.countDocuments({
      startTime: { $gte: todayStart, $lt: todayEnd },
      $or: [
        { status: "completed" },
        { status: "active", endTime: { $gt: now } },
        { status: "pending", startTime: { $gt: pendingCutoff }, endTime: { $gt: now } },
      ],
    }),
    Reservation.countDocuments({ status: "active", startTime: { $lte: now }, endTime: { $gt: now } }),
    Reservation.countDocuments({ status: "pending", startTime: { $gt: pendingCutoff }, endTime: { $gt: now } }),
    Reservation.countDocuments({ status: "cancelled" }),
    Reservation.countDocuments({ status: "completed" }),
  ]);

  return { todayTotal, activeNow, pending, cancelled, completed };
};

export const getReservationById = async (id) => {
  assertValidObjectId(id, "reservation id");
  const reservationFields = "_id user seat startTime endTime status createdAt updatedAt checkedInAt checkedOutAt cancelledAt cancellationReason extensionCount lastExtendedAt";
  const [r, history] = await Promise.all([
    Reservation.findById(id)
      .select(reservationFields)
      .populate("user", "fullName name email studentId universityId avatar photo department phone bio")
      .populate("seat", "seatNumber zone floor")
      .lean(),
    ReservationLog.find({ reservation: id })
      .select("action createdAt admin")
      .sort({ createdAt: 1 })
      .populate("admin", "fullName name email")
      .lean(),
  ]);
  if (!r) throw Object.assign(new Error("Reservation not found"), { statusCode: 404 });
  if (r.user && (!r.user.universityId || !r.user.fullName || !r.user.department)) {
    const registry = await Registry.findOne({ claimedBy: r.user._id, role: "student" })
      .select("universityId fullName department")
      .lean();
    r.user = serializeReservationStudent(r.user, registry);
  } else if (r.user) {
    r.user = serializeReservationStudent(r.user);
  }
  return { ...r, history };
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
  const r = await Reservation.findOneAndUpdate(
    { _id: id, status: "pending" },
    { $set: { status: "no_show", cancelledAt: new Date(), cancelReason: "no_show" } },
    { returnDocument: "after" }
  ).populate("user", "fullName name email studentId").populate("seat", "seatNumber zone floor");
  if (!r) throw Object.assign(new Error("Pending reservation not found"), { statusCode: 404 });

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

  const r = await Reservation.findOneAndUpdate(
    { _id: id, status: "pending", checkedInAt: { $exists: false } },
    { $set: { checkedInAt: new Date(), status: "active" } },
    { returnDocument: "after" }
  ).populate("seat");
  if (!r) throw Object.assign(new Error("Reservation is not in a checkable state"), { statusCode: 400 });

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

  const r = await Reservation.findOneAndUpdate(
    { _id: id, status: "active", checkedInAt: { $exists: true }, checkedOutAt: { $exists: false } },
    { $set: { checkedOutAt: new Date(), status: "completed" } },
    { returnDocument: "after" }
  ).populate("seat");
  if (!r) throw Object.assign(new Error("Active checked-in reservation not found"), { statusCode: 400 });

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
export const lookupReservationByQr = async (qrCode, adminId = null) => {
  const code = String(qrCode || "").trim();
  const recordRejectedScan = async () => {
    try {
      await AuditLog.create({
        action: "reservation_qr_verification_failed",
        details: { result: "rejected" },
        performedBy: adminId,
      });
    } catch (err) {
      console.error("AuditLog write failed (rejected QR verification):", err.message);
    }
  };
  if (!code) {
    await recordRejectedScan();
    throw Object.assign(new Error("QR code is required"), { statusCode: 400 });
  }

  if (!verifyQrTokenSignature(code)) {
    await recordRejectedScan();
    throw Object.assign(new Error("Invalid or tampered QR code"), { statusCode: 400 });
  }

  const r = await Reservation.findOne({ qrCode: code }).populate("user").populate("seat").lean();
  if (!r) {
    await recordRejectedScan();
    throw Object.assign(new Error("No reservation found for this QR code"), { statusCode: 404 });
  }

  try {
    await ReservationLog.create({
      user: r.user?._id ?? r.user,
      reservation: r._id,
      seat: r.seat?._id ?? r.seat ?? null,
      action: "qr_verify",
      admin: adminId,
    });
  } catch (err) {
    console.error("ReservationLog write failed (QR verification):", err.message);
  }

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
  if (status && status !== "all") filter.isActive = status === "active";
  if (zone && zone !== "all") filter.zone = zone;
  if (search && String(search).trim()) {
    const re = new RegExp(escapeRegex(String(search).trim()), "i");
    filter.seatNumber = re;
  }

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 10));
  const safeSortBy = ["seatNumber", "zone", "isActive", "createdAt"].includes(sortBy) ? sortBy : "seatNumber";
  const skip = (safePage - 1) * safeLimit;
  const sort = { [safeSortBy]: sortDir === "asc" ? 1 : -1 };
  const { start: todayStart, end: todayEnd } = officialTodayRange();
  const now = getOfficialNow();
  const pendingCutoff = new Date(now.getTime() - NO_SHOW_MINUTES * 60_000);

  const [seats, total] = await Promise.all([
    Seat.find(filter).sort(sort).skip(skip).limit(safeLimit).lean(),
    Seat.countDocuments(filter),
  ]);

  const seatIds = seats.map((s) => s._id);

  const [historyAgg, todayAgg, currentAndNext] = await Promise.all([
    seatIds.length
      ? Reservation.aggregate([
        { $match: { seat: { $in: seatIds }, status: { $in: ["completed", "cancelled", "no_show"] } } },
        { $group: { _id: "$seat", count: { $sum: 1 } } },
      ])
      : [],
    seatIds.length
      ? Reservation.aggregate([
        {
          $match: {
            seat: { $in: seatIds },
            startTime: { $gte: todayStart, $lt: todayEnd },
            $or: [
              { status: "completed" },
              { status: "active", endTime: { $gt: now } },
              { status: "pending", startTime: { $gt: pendingCutoff }, endTime: { $gt: now } },
            ],
          },
        },
        { $group: { _id: "$seat", count: { $sum: 1 } } },
      ])
      : [],
    seatIds.length
      ? Reservation.find({
        seat: { $in: seatIds },
        endTime: { $gt: now },
        $or: [
          { status: "active" },
          { status: "pending", startTime: { $gt: pendingCutoff } },
        ],
      })
        .select("seat startTime endTime status")
        .sort({ startTime: 1 })
        .lean()
      : [],
  ]);

  const historyMap = Object.fromEntries(historyAgg.map((r) => [String(r._id), r.count]));
  const todayMap = Object.fromEntries(todayAgg.map((r) => [String(r._id), r.count]));
  const nowBySeat = new Map();
  const nextBySeat = new Map();
  for (const reservation of currentAndNext) {
    const key = String(reservation.seat);
    if (
      reservation.status === "active" &&
      reservation.startTime <= now &&
      reservation.endTime > now
    ) {
      nowBySeat.set(key, reservation);
    } else if (!nextBySeat.has(key) && reservation.startTime >= now) {
      nextBySeat.set(key, reservation);
    } else if (
      reservation.status === "pending" &&
      reservation.startTime < now &&
      reservation.startTime > pendingCutoff &&
      !nextBySeat.has(key)
    ) {
      nextBySeat.set(key, reservation);
    }
  }

  const data = seats.map((s) => {
    const seatKey = String(s._id);
    const booking = nowBySeat.get(seatKey) || nextBySeat.get(seatKey);
    return withId({
      ...s,
      historicalReservations: historyMap[seatKey] ?? 0,
      todayReservations: todayMap[seatKey] ?? 0,
      currentOrNextBooking: booking
        ? { startTime: booking.startTime, endTime: booking.endTime, status: booking.status }
        : null,
    });
  });

  const stats = {
    total: await Seat.countDocuments({}),
    inService: await Seat.countDocuments({ isActive: true }),
  };

  return {
    data,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 1,
    },
    stats,
  };
};

const auditLibraryChange = (user, action, changes) => {
  if (!user?._id) return Promise.resolve();
  return AuditLog.create({
    userId: user._id,
    performedBy: user._id,
    action,
    details: { changes },
  });
};

export const createSeat = async (data, actor) => {
  const seat = await Seat.create({
    ...data,
    isActive: data.status ? data.status === "available" : data.isActive,
    status: data.status || (data.isActive === false ? "unavailable" : "available"),
  });
  await auditLibraryChange(actor, "library_seat_created", [
    { field: "seatNumber", from: null, to: seat.seatNumber },
  ]);
  return seat;
};

export const getSeatById = async (id) => {
  assertValidObjectId(id, "seat id");
  const seat = await Seat.findById(id).lean();
  if (!seat) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  return withId(seat);
};

export const updateSeat = async (id, data, actor) => {
  const updates = { ...data };
  if (updates.status) updates.isActive = updates.status === "available";
  else if (updates.isActive !== undefined && updates.status === undefined) {
    updates.status = updates.isActive ? "available" : "unavailable";
  }
  const before = await Seat.findById(id).lean();
  if (!before) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  if (updates.isActive === false) {
    const now = getOfficialNow();
    const pendingCutoff = new Date(now.getTime() - NO_SHOW_MINUTES * 60_000);
    if (await Reservation.exists({
      seat: id,
      endTime: { $gt: now },
      $or: [
        { status: "active" },
        { status: "pending", startTime: { $gt: pendingCutoff } },
      ],
    })) {
      throw Object.assign(new Error("Seat has a current or valid upcoming reservation and cannot be disabled."), { statusCode: 409 });
    }
  }
  const seat = await Seat.findByIdAndUpdate(id, updates, { returnDocument: "after", runValidators: true });
  if (!seat) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  await auditLibraryChange(actor, "library_seat_updated", [
    { field: "seatNumber", from: before.seatNumber, to: seat.seatNumber },
    { field: "status", from: before.status || (before.isActive ? "available" : "unavailable"), to: seat.status },
  ]);
  return seat;
};

export const deleteSeat = async (id, actor) => {
  assertValidObjectId(id, "seat id");
  if (await Reservation.exists({ seat: id })) {
    throw Object.assign(new Error("This seat has reservation history and cannot be deleted."), { statusCode: 409 });
  }
  const seat = await Seat.findByIdAndDelete(id);
  if (!seat) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  await auditLibraryChange(actor, "library_seat_deleted", [
    { field: "seatNumber", from: seat.seatNumber, to: null },
  ]);
  return seat;
};

export const updateSeatStatus = async (id, status, actor) => {
  const normalizedStatus = status === "active"
    ? "available"
    : status === "inactive"
      ? "unavailable"
      : status;
  if (!["available", "unavailable", "maintenance"].includes(normalizedStatus)) {
    throw Object.assign(new Error("Invalid seat status."), { statusCode: 400 });
  }
  const before = await Seat.findById(id).lean();
  if (!before) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  if (normalizedStatus !== "available") {
    const now = getOfficialNow();
    const pendingCutoff = new Date(now.getTime() - NO_SHOW_MINUTES * 60_000);
    if (await Reservation.exists({
      seat: id,
      endTime: { $gt: now },
      $or: [
        { status: "active" },
        { status: "pending", startTime: { $gt: pendingCutoff } },
      ],
    })) {
      throw Object.assign(new Error("Seat has a current or valid upcoming reservation and cannot be taken out of service."), { statusCode: 409 });
    }
  }
  const seat = await Seat.findByIdAndUpdate(
    id,
    { status: normalizedStatus, isActive: normalizedStatus === "available" },
    { returnDocument: "after", runValidators: true }
  );
  if (!seat) throw Object.assign(new Error("Seat not found"), { statusCode: 404 });
  await auditLibraryChange(actor, "library_seat_status_changed", [
    { field: "status", from: before.status || (before.isActive ? "available" : "unavailable"), to: normalizedStatus },
  ]);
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
  const { start, end } = date ? officialDateRange(date) : officialTodayRange();
  return Reservation.find({ seat: id, startTime: { $gte: start, $lt: end } })
    .select("_id seat user startTime endTime status createdAt checkedInAt checkedOutAt cancelledAt cancellationReason")
    .populate("user", "fullName name email universityId avatar photo department")
    .sort({ startTime: 1 })
    .lean();
};

// ─── Books ──────────────────────────────────────────────────────────────────
export const listBooks = async (query = {}, actor = null) => {
  const { filter, pagination, sort } = buildBookListQuery(query);
  if (actor?.role === "librarian") {
    filter.format = { $in: ["physical", "both"] };
  }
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

export const createBook = async (data, files, actor = null) => {
  if (actor?.role === "librarian" && !["physical", "both", undefined, ""].includes(data.format)) {
    throw Object.assign(new Error("Librarians may only manage physical library books."), { statusCode: 403 });
  }
  if (actor?.role === "librarian" && !data.format) data.format = "physical";
  if (actor?.role === "librarian" && files?.ebookFile?.[0]) {
    throw Object.assign(new Error("Librarians may upload physical book covers, not e-book files."), { statusCode: 403 });
  }
  if (files?.coverImage?.[0]) {
    const result = await uploadCoverImage(files.coverImage[0].buffer);
    data.coverImage = { url: result.secure_url, publicId: result.public_id };
  }
  if (files?.ebookFile?.[0]) {
    const result = await uploadEbookFile(files.ebookFile[0].buffer);
    data.ebookFile = { publicId: result.public_id, resourceType: result.resource_type };
  }
  const book = await Book.create(data);
  await auditLibraryChange(actor, "library_book_created", [
    { field: "title", from: null, to: book.title },
    { field: "isbn", from: null, to: book.isbn || null },
  ]);
  return book;
};

export const updateBook = async (id, data, files, actor = null) => {
  const existingBook = await Book.findById(id);
  if (!existingBook) throw Object.assign(new Error("Book not found"), { statusCode: 404 });
  if (actor?.role === "librarian" && !["physical", "both"].includes(existingBook.format)) {
    throw Object.assign(new Error("Librarians may only manage physical library books."), { statusCode: 403 });
  }
  if (actor?.role === "librarian" && data.format && !["physical", "both"].includes(data.format)) {
    throw Object.assign(new Error("Librarians may only manage physical library books."), { statusCode: 403 });
  }
  if (actor?.role === "librarian" && files?.ebookFile?.[0]) {
    throw Object.assign(new Error("Librarians may upload physical book covers, not e-book files."), { statusCode: 403 });
  }
  if (data.status === "archived") {
    const activeLoans = await Borrow.countDocuments({
      book: id,
      status: { $in: ["active", "overdue"] },
    });
    if (activeLoans) {
      throw Object.assign(new Error("A book with active loans cannot be archived."), { statusCode: 409 });
    }
  }
  if (data.totalCopies !== undefined && Number(data.totalCopies) < existingBook.totalCopies) {
    const activeLoans = await Borrow.countDocuments({
      book: id,
      status: { $in: ["active", "overdue"] },
    });
    if (Number(data.totalCopies) < activeLoans) {
      throw Object.assign(new Error("Total copies cannot be lower than the number of books currently on loan."), { statusCode: 409 });
    }
    data.availableCopies = Math.min(
      Number(data.availableCopies ?? existingBook.availableCopies),
      Number(data.totalCopies) - activeLoans
    );
  }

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
  if (!book) throw Object.assign(new Error("Book not found"), { statusCode: 404 });
  await auditLibraryChange(actor, "library_book_updated", [
    { field: "title", from: existingBook.title, to: book.title },
    { field: "isbn", from: existingBook.isbn || null, to: book.isbn || null },
    { field: "totalCopies", from: existingBook.totalCopies, to: book.totalCopies },
    { field: "shelfLocation", from: existingBook.shelfLocation || null, to: book.shelfLocation || null },
  ]);
  return book;
};

export const deleteBook = async (id, actor = null) => {
  const book = await Book.findById(id);
  if (!book) throw Object.assign(new Error("Book not found"), { statusCode: 404 });

  const activeLoans = await Borrow.countDocuments({
    book: id,
    status: { $in: ["active", "overdue"] },
  });
  if (activeLoans) {
    throw Object.assign(new Error("This book has active loans and cannot be deleted or archived."), { statusCode: 409 });
  }
  const hasHistory = await Borrow.exists({ book: id });
  if (hasHistory) {
    book.status = "archived";
    await book.save();
    await auditLibraryChange(actor, "library_book_archived", [
      { field: "status", from: "active", to: "archived" },
    ]);
    return { book, archived: true };
  }

  await Book.findByIdAndDelete(id);
  if (book.coverImage?.publicId) {
    await deleteCloudinaryResource(book.coverImage.publicId, "image", "upload");
  }
  if (book.ebookFile?.publicId) {
    await deleteCloudinaryResource(book.ebookFile.publicId, book.ebookFile.resourceType || "raw", "authenticated");
  }

  await auditLibraryChange(actor, "library_book_deleted", [
    { field: "title", from: book.title, to: null },
    { field: "isbn", from: book.isbn || null, to: null },
  ]);
  return { book, archived: false };
};

export const getBookBorrowHistory = async (id, actor = null) => {
  assertValidObjectId(id, "book id");
  const book = await Book.findById(id).select("format").lean();
  if (!book || (actor?.role === "librarian" && book.format === "ebook")) {
    throw Object.assign(new Error("Book not found"), { statusCode: 404 });
  }
  return Borrow.find({ book: id })
    .select("borrower status borrowedAt dueDate returnedAt issuedBy returnedBy")
    .populate("borrower", "name fullName universityId studentId")
    .populate("issuedBy", "name fullName")
    .populate("returnedBy", "name fullName")
    .sort({ borrowedAt: -1 })
    .lean();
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