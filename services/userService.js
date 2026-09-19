import User from "../model/User.js";
import AuditLog from "../model/AuditLog.js";
import Reservation from "../model/Reservation.js";
import BookReservation from "../model/BookReservation.js";
import { AppError } from "../utils/AppError.js";
import { parsePaginationQuery, buildPaginationMeta } from "../utils/pagination.js";
import { buildSearchQuery, pickAllowedFilters } from "../utils/queryBuilder.js";
import { formatAuditLog, formatUserForAdmin } from "../utils/formatters.js";

const SAFE_USER_SELECT = "-password -verifyCode -verifyCodeExpires -resetCode -resetCodeExpires";
const ROLES = ["student", "admin"];
const ACCOUNT_STATUSES = ["active", "suspended", "banned", "pending"];
const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;

const writeAuditLog = async ({ userId, action, details = {}, performedBy = null }) =>
  AuditLog.create({ userId, action, details, performedBy });

const buildChangedFields = (before, after, fields) =>
  fields
    .filter((field) => before[field] !== after[field])
    .map((field) => ({ field, from: before[field] ?? null, to: after[field] ?? null }));

const validatePassword = (password) => {
  if (!PASSWORD_PATTERN.test(String(password || ""))) {
    throw new AppError("Password must be at least 8 characters and include uppercase, lowercase, and a number", 400);
  }
};

export const createUserByAdmin = async (payload, currentUserId) => {
  const fullName = String(payload.fullName || payload.name || "").trim();
  const email = String(payload.email || "").trim().toLowerCase();

  if (!fullName || !email) {
    throw new AppError("Name and email are required", 400);
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new AppError("Invalid email", 400);
  validatePassword(payload.password);

  if (payload.role && !ROLES.includes(payload.role)) throw new AppError("Invalid role", 400);
  if (payload.accountStatus && !ACCOUNT_STATUSES.includes(payload.accountStatus)) {
    throw new AppError("Invalid status", 400);
  }

  const existing = await User.findOne({ email });
  if (existing) throw new AppError("Email is already in use", 400);

  const user = await User.create({
    fullName,
    name: fullName,
    email,
    password: payload.password,
    studentId: payload.studentId ? String(payload.studentId).trim().toUpperCase() : null,
    universityId: payload.studentId ? String(payload.studentId).trim().toUpperCase() : null,
    role: payload.role || "student",
    accountStatus: payload.accountStatus || "pending",
    status: payload.accountStatus || "pending",
    emailVerified: Boolean(payload.emailVerified),
    isVerified: Boolean(payload.emailVerified),
    universityVerified: Boolean(payload.universityVerified),
    isUniversityVerified: Boolean(payload.universityVerified),
    provider: "local",
  });

  await writeAuditLog({
    userId: user._id,
    action: "user_created",
    details: {
      after: formatUserForAdmin(user),
      changes: [
        { field: "fullName", from: null, to: user.fullName },
        { field: "email", from: null, to: user.email },
        { field: "studentId", from: null, to: user.studentId || null },
        { field: "role", from: null, to: user.role },
        { field: "accountStatus", from: null, to: user.accountStatus },
      ],
    },
    performedBy: currentUserId,
  });

  return formatUserForAdmin(user);
};

export const listUsers = async (query) => {
  const { page, limit, skip } = parsePaginationQuery(query);
  const searchFilter = buildSearchQuery(query.search, [
    "fullName",
    "name",
    "email",
    "studentId",
    "universityId",
  ]);
  const exactFilters = pickAllowedFilters(query, { role: "role" });
  const andFilters = [];
  if (query.emailVerified === "true" || query.emailVerified === true) {
    andFilters.push({ $or: [{ emailVerified: true }, { isVerified: true }] });
  }
  if (query.emailVerified === "false" || query.emailVerified === false) {
    andFilters.push({ emailVerified: { $ne: true }, isVerified: { $ne: true } });
  }
  if (query.universityVerified === "true" || query.universityVerified === true) {
    andFilters.push({ $or: [{ universityVerified: true }, { isUniversityVerified: true }] });
  }
  if (query.universityVerified === "false" || query.universityVerified === false) {
    andFilters.push({ universityVerified: { $ne: true }, isUniversityVerified: { $ne: true } });
  }
  const requestedStatus = query.accountStatus || query.status;
  if (requestedStatus && requestedStatus !== "all") {
    andFilters.push({ $or: [{ accountStatus: requestedStatus }, { status: requestedStatus }] });
  }

  const filter = { deletedAt: null, ...exactFilters };
  if (Object.keys(searchFilter).length) andFilters.push(searchFilter);
  if (andFilters.length) filter.$and = andFilters;
  const allowedSorts = new Set(["fullName", "email", "studentId", "role", "accountStatus", "lastLogin", "createdAt"]);
  const sortBy = allowedSorts.has(query.sortBy) ? query.sortBy : "createdAt";
  const sortDir = query.sortDir === "asc" ? 1 : -1;

  const [users, total] = await Promise.all([
    User.find(filter)
      .select(SAFE_USER_SELECT)
      .sort({ [sortBy]: sortDir })
      .skip(skip)
      .limit(limit),
    User.countDocuments(filter),
  ]);

  return {
    data: users.map(formatUserForAdmin),
    pagination: buildPaginationMeta(total, page, limit),
  };
};

export const updateUserRoleById = async (userId, role, currentUserId) => {
  if (!ROLES.includes(role)) {
    throw new AppError("Invalid role", 400);
  }
  const user = await User.findOne({ _id: userId, deletedAt: null }).select(SAFE_USER_SELECT);
  if (!user) throw new AppError("User not found", 404);
  if (user._id.toString() === currentUserId.toString()) {
    throw new AppError("Cannot change your own role", 400);
  }
  const previousRole = user.role;
  user.role = role;
  await user.save();
  await writeAuditLog({
    userId,
    action: "role_changed",
    details: { from: previousRole, to: role, changes: [{ field: "role", from: previousRole, to: role }] },
    performedBy: currentUserId,
  });
  return formatUserForAdmin(user);
};

export const deleteUserById = async (userId, currentUserId) => {
  const user = await User.findOne({ _id: userId, deletedAt: null });
  if (!user) throw new AppError("User not found", 404);
  if (user._id.toString() === currentUserId.toString()) {
    throw new AppError("Cannot delete your own account", 400);
  }
  user.deletedAt = new Date();
  await user.save();
  await writeAuditLog({
    userId,
    action: "user_deleted",
    details: { deletedAt: user.deletedAt },
    performedBy: currentUserId,
  });
  return true;
};

export const updateUserStatusById = async (userId, status, currentUserId) => {
  if (!ACCOUNT_STATUSES.includes(status)) {
    throw new AppError("Invalid status", 400);
  }
  const user = await User.findOne({ _id: userId, deletedAt: null }).select(SAFE_USER_SELECT);
  if (!user) throw new AppError("User not found", 404);
  if (user._id.toString() === currentUserId?.toString() && status !== "active") {
    throw new AppError("Cannot restrict your own account", 400);
  }
  const previousStatus = user.accountStatus || user.status;
  user.accountStatus = status;
  user.status = status;
  await user.save();
  await writeAuditLog({
    userId,
    action: status === "suspended" ? "account_suspended" : status === "banned" ? "account_banned" : "account_status_changed",
    details: { from: previousStatus, to: status, changes: [{ field: "accountStatus", from: previousStatus, to: status }] },
    performedBy: currentUserId,
  });
  return formatUserForAdmin(user);
};

export const updateUserById = async (userId, payload, currentUserId) => {
  const user = await User.findOne({ _id: userId, deletedAt: null }).select(SAFE_USER_SELECT);
  if (!user) throw new AppError("User not found", 404);

  const updates = {};
  if (payload.fullName !== undefined) updates.fullName = String(payload.fullName).trim();
  if (payload.email !== undefined) updates.email = String(payload.email).trim().toLowerCase();
  if (payload.studentId !== undefined) updates.studentId = payload.studentId ? String(payload.studentId).trim().toUpperCase() : null;
  if (payload.role !== undefined) {
    if (!ROLES.includes(payload.role)) throw new AppError("Invalid role", 400);
    if (user._id.toString() === currentUserId.toString() && payload.role !== user.role) {
      throw new AppError("Cannot change your own role", 400);
    }
    updates.role = payload.role;
  }
  if (payload.accountStatus !== undefined) {
    if (!ACCOUNT_STATUSES.includes(payload.accountStatus)) throw new AppError("Invalid status", 400);
    if (user._id.toString() === currentUserId.toString() && payload.accountStatus !== "active") {
      throw new AppError("Cannot restrict your own account", 400);
    }
    updates.accountStatus = payload.accountStatus;
    updates.status = payload.accountStatus;
  }
  if (payload.emailVerified !== undefined) {
    updates.emailVerified = Boolean(payload.emailVerified);
    updates.isVerified = Boolean(payload.emailVerified);
  }
  if (payload.universityVerified !== undefined) {
    updates.universityVerified = Boolean(payload.universityVerified);
    updates.isUniversityVerified = Boolean(payload.universityVerified);
  }
  if (payload.password) {
    validatePassword(payload.password);
    updates.password = payload.password;
  }

  const before = formatUserForAdmin(user);
  Object.assign(user, updates);
  user.name = user.fullName || user.name;
  user.universityId = user.studentId || user.universityId;
  await user.save();
  const after = formatUserForAdmin(user);
  const changes = buildChangedFields(before, after, [
    "fullName",
    "email",
    "studentId",
    "role",
    "accountStatus",
    "emailVerified",
    "universityVerified",
  ]);

  await writeAuditLog({
    userId,
    action: "user_updated",
    details: { before, after, changes },
    performedBy: currentUserId,
  });

  return after;
};

export const updateUserUniversityVerificationById = async (userId, universityVerified, currentUserId) => {
  const user = await User.findOne({ _id: userId, deletedAt: null }).select(SAFE_USER_SELECT);
  if (!user) throw new AppError("User not found", 404);
  const previousValue = Boolean(user.universityVerified || user.isUniversityVerified);
  user.universityVerified = Boolean(universityVerified);
  user.isUniversityVerified = Boolean(universityVerified);
  await user.save();
  await writeAuditLog({
    userId,
    action: universityVerified ? "university_verified" : "university_unverified",
    details: {
      from: previousValue,
      to: Boolean(universityVerified),
      changes: [{ field: "universityVerified", from: previousValue, to: Boolean(universityVerified) }],
    },
    performedBy: currentUserId,
  });
  return formatUserForAdmin(user);
};

export const bulkUpdateUsers = async ({ ids = [], action, value, currentUserId }) => {
  if (!Array.isArray(ids) || ids.length === 0) throw new AppError("No users selected", 400);
  const uniqueIds = [...new Set(ids.map(String))].filter((id) => id !== currentUserId.toString());
  if (uniqueIds.length === 0) throw new AppError("No eligible users selected", 400);

  if (action === "softDelete") {
    const deletedAt = new Date();
    const result = await User.updateMany({ _id: { $in: uniqueIds }, deletedAt: null }, { $set: { deletedAt, updatedAt: deletedAt } });
    await AuditLog.insertMany(uniqueIds.map((userId) => ({ userId, action: "user_deleted", details: { deletedAt }, performedBy: currentUserId })));
    return { modifiedCount: result.modifiedCount };
  }

  if (action === "status") {
    if (!ACCOUNT_STATUSES.includes(value)) throw new AppError("Invalid status", 400);
    const result = await User.updateMany(
      { _id: { $in: uniqueIds }, deletedAt: null },
      { $set: { accountStatus: value, status: value, updatedAt: new Date() } }
    );
    await AuditLog.insertMany(uniqueIds.map((userId) => ({ userId, action: "account_status_changed", details: { to: value }, performedBy: currentUserId })));
    return { modifiedCount: result.modifiedCount };
  }

  if (action === "universityVerification") {
    const verified = Boolean(value);
    const result = await User.updateMany(
      { _id: { $in: uniqueIds }, deletedAt: null },
      { $set: { universityVerified: verified, isUniversityVerified: verified, updatedAt: new Date() } }
    );
    await AuditLog.insertMany(uniqueIds.map((userId) => ({ userId, action: verified ? "university_verified" : "university_unverified", details: { to: verified }, performedBy: currentUserId })));
    return { modifiedCount: result.modifiedCount };
  }

  throw new AppError("Invalid bulk action", 400);
};

export const getUserDetailsById = async (userId) => {
  const [user, seatReservations, bookReservations, auditLogs] = await Promise.all([
    User.findOne({ _id: userId, deletedAt: null }).select(SAFE_USER_SELECT),
    Reservation.find({ user: userId }).select("status createdAt startTime endTime").sort({ createdAt: -1 }).limit(100),
    BookReservation.find({ user: userId }).select("status createdAt reservedAt").sort({ createdAt: -1 }).limit(100),
    AuditLog.find({ userId }).populate("performedBy", "fullName name email").sort({ createdAt: -1 }).limit(50),
  ]);

  if (!user) throw new AppError("User not found", 404);

  const reservations = [...seatReservations, ...bookReservations];
  const analytics = {
    totalReservations: reservations.length,
    activeReservations: reservations.filter((r) => ["pending", "active", "approved", "borrowed"].includes(r.status)).length,
    cancelledReservations: reservations.filter((r) => r.status === "cancelled").length,
    noShows: reservations.filter((r) => r.status === "expired" || r.status === "no-show").length,
  };

  return {
    user: formatUserForAdmin(user),
    analytics,
    auditLogs: auditLogs.map(formatAuditLog),
  };
};

export const listUserAuditLogs = async (userId) => {
  const logs = await AuditLog.find({ userId }).populate("performedBy", "fullName name email").sort({ createdAt: -1 }).limit(100);
  return logs.map(formatAuditLog);
};

// ─────────────────────────────────────────────────────────────────────────────
// NEW: Global audit log feed — every action by every admin, for the
// "Audit Log" tab in UserAuthorityPage (role created/updated/deleted,
// permission changes, status changes, logins, etc). This is different
// from listUserAuditLogs above, which scopes to a single user.
// ─────────────────────────────────────────────────────────────────────────────
export const listAuditLogs = async (query = {}) => {
  const { page, limit, skip } = parsePaginationQuery(query);

  const filter = {};
  if (query.action && query.action !== "all") filter.action = query.action;
  if (query.userId) filter.userId = query.userId;

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .populate("userId", "fullName name email")
      .populate("performedBy", "fullName name email")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    AuditLog.countDocuments(filter),
  ]);

  return {
    data: logs.map(formatAuditLog),
    pagination: buildPaginationMeta(total, page, limit),
  };
};

export const createUserAuditLog = writeAuditLog;