import AuditLog from "../model/AuditLog.js";
import Librarian from "../model/Librarian.js";
import Registry from "../model/Registry.js";
import RefreshToken from "../model/RefreshToken.js";
import User from "../model/User.js";
import { passwordService } from "./password.service.js";
import { isValidUsername } from "../utils/username.js";

const fail = (message, statusCode) => Object.assign(new Error(message), { statusCode });
const normalized = (value) => String(value || "").trim();
const normalizeEmail = (value) => normalized(value).toLowerCase();
const normalizeUsername = (value) => normalized(value).toLowerCase();
const normalizeLibrarianId = (value) =>
  normalized(value).toUpperCase().replace(/\s+/g, " ").replace(/^L\s*(\d+)$/, "L $1");

const audit = (userId, performedBy, action, changes = []) =>
  AuditLog.create({
    userId,
    performedBy,
    action,
    details: { changes },
  });

const serializeLibrarian = (librarian) => ({
  id: String(librarian._id),
  librarianId: librarian.librarianId,
  fullName: librarian.fullName,
  email: librarian.email,
  phone: librarian.phone || "",
  username: librarian.username,
  status: librarian.status,
  createdAt: librarian.createdAt,
  updatedAt: librarian.updatedAt,
  userId: String(librarian.user),
  createdBy: librarian.createdBy
    ? {
      id: String(librarian.createdBy._id || librarian.createdBy),
      name: librarian.createdBy.fullName || librarian.createdBy.name || null,
    }
    : null,
});

const assertRequired = ({ librarianId, fullName, email, username }) => {
  if (!librarianId || !fullName || !email || !username) {
    throw fail("Librarian ID, full name, email, and username are required.", 400);
  }
  if (!/^[A-Z0-9][A-Z0-9 _-]{1,31}$/.test(librarianId)) {
    throw fail("University Librarian ID must be 2-32 letters, numbers, spaces, hyphens, or underscores.", 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail("A valid email address is required.", 400);
  if (!isValidUsername(username)) throw fail("Username must be 2-40 letters, numbers, periods, or underscores.", 400);
};

const assertStrongPassword = (password) => {
  if (!passwordService.validateStrength(password)) {
    throw fail(
      "Password must be at least 8 characters and include uppercase, lowercase, number, and special character.",
      400
    );
  }
};

export const librarianService = {
  async list({ page = 1, limit = 20, search = "", status = "all" } = {}) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const filter = {};
    if (status !== "all") filter.status = status;
    const query = normalized(search);
    if (query) {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = new RegExp(escaped, "i");
      filter.$or = [
        { librarianId: pattern },
        { fullName: pattern },
        { username: pattern },
      ];
    }

    const [rows, total] = await Promise.all([
      Librarian.find(filter)
        .populate("createdBy", "name fullName")
        .sort({ createdAt: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
      Librarian.countDocuments(filter),
    ]);

    return {
      data: rows.map(serializeLibrarian),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  },

  async create(payload, performedBy) {
    const values = {
      librarianId: normalizeLibrarianId(payload.librarianId),
      fullName: normalized(payload.fullName),
      email: normalizeEmail(payload.email),
      phone: normalized(payload.phone),
      username: normalizeUsername(payload.username),
    };
    assertRequired(values);
    assertStrongPassword(payload.password);
    if (await Librarian.exists({ librarianId: values.librarianId })) {
      throw fail("University Librarian ID is already registered.", 409);
    }
    if (await User.exists({ $or: [{ email: values.email }, { username: values.username }] })) {
      throw fail("Email address or username is already in use.", 409);
    }

    const user = await User.create({
      name: values.fullName,
      fullName: values.fullName,
      email: values.email,
      username: values.username,
      phone: values.phone,
      password: payload.password,
      provider: "local",
      role: "librarian",
      status: "active",
      accountStatus: "active",
      isVerified: true,
      emailVerified: true,
      isUniversityVerified: false,
    });

    let librarian;
    try {
      librarian = await Librarian.create({
        ...values,
        user: user._id,
        createdBy: performedBy,
      });
    } catch (error) {
      await User.findByIdAndDelete(user._id);
      if (error.code === 11000) throw fail("Librarian ID, email, or username is already in use.", 409);
      throw error;
    }

    await audit(user._id, performedBy, "librarian_account_created", [
      { field: "librarianId", from: null, to: librarian.librarianId },
      { field: "fullName", from: null, to: librarian.fullName },
      { field: "email", from: null, to: librarian.email },
      { field: "username", from: null, to: librarian.username },
    ]);
    return serializeLibrarian(librarian);
  },

  async update(id, payload, performedBy) {
    const librarian = await Librarian.findById(id);
    if (!librarian) throw fail("Librarian not found.", 404);
    const user = await User.findById(librarian.user);
    if (!user) throw fail("Linked librarian login account not found.", 409);

    const fields = ["librarianId", "fullName", "email", "phone", "username"];
    const before = {};
    const after = {};
    for (const field of fields) {
      if (payload[field] === undefined) continue;
      before[field] = librarian[field];
      after[field] = field === "librarianId"
        ? normalizeLibrarianId(payload[field])
        : field === "email" || field === "username"
          ? normalizeEmail(payload[field])
          : normalized(payload[field]);
    }
    if ("librarianId" in after && !after.librarianId) throw fail("Librarian ID is required.", 400);
    if ("fullName" in after && !after.fullName) throw fail("Full name is required.", 400);
    if ("email" in after && !after.email) throw fail("Email is required.", 400);
    if ("username" in after && !after.username) throw fail("Username is required.", 400);

    if (after.librarianId && await Librarian.exists({ librarianId: after.librarianId, _id: { $ne: id } })) {
      throw fail("University Librarian ID is already registered.", 409);
    }
    if (after.email || after.username) {
      const identityFilter = [];
      if (after.email) identityFilter.push({ email: after.email });
      if (after.username) identityFilter.push({ username: after.username });
      if (await User.exists({ _id: { $ne: user._id }, $or: identityFilter })) {
        throw fail("Email address or username is already in use.", 409);
      }
    }

    Object.assign(librarian, after);
    if (after.fullName) {
      user.name = after.fullName;
      user.fullName = after.fullName;
    }
    if (after.email) user.email = after.email;
    if (after.username) user.username = after.username;
    if (after.phone !== undefined) user.phone = after.phone;

    await Promise.all([librarian.save(), user.save()]);
    const changes = fields
      .filter((field) => before[field] !== undefined && before[field] !== after[field])
      .map((field) => ({ field, from: before[field], to: after[field] }));
    if (changes.length) await audit(user._id, performedBy, "librarian_account_updated", changes);
    return serializeLibrarian(librarian);
  },

  async setStatus(id, status, performedBy) {
    if (!["active", "inactive"].includes(status)) throw fail("Status must be active or inactive.", 400);
    const librarian = await Librarian.findById(id);
    if (!librarian) throw fail("Librarian not found.", 404);
    const user = await User.findById(librarian.user);
    if (!user) throw fail("Linked librarian login account not found.", 409);
    if (librarian.status === status && user.status === (status === "active" ? "active" : "suspended")) {
      return serializeLibrarian(librarian);
    }
    const previousStatus = librarian.status;
    librarian.status = status;
    user.status = status === "active" ? "active" : "suspended";
    await Promise.all([librarian.save(), user.save()]);
    await audit(user._id, performedBy, "librarian_account_status_changed", [
      { field: "status", from: previousStatus, to: status },
    ]);
    return serializeLibrarian(librarian);
  },

  async resetPassword(id, password, performedBy) {
    assertStrongPassword(password);
    const librarian = await Librarian.findById(id);
    if (!librarian) throw fail("Librarian not found.", 404);
    const user = await User.findById(librarian.user).select("+password +refreshTokens");
    if (!user) throw fail("Linked librarian login account not found.", 409);
    user.password = password;
    user.refreshTokens = [];
    await user.save();
    await RefreshToken.deleteMany({ userId: user._id });
    await audit(user._id, performedBy, "librarian_password_reset");
    return serializeLibrarian(librarian);
  },

  async searchStudents({ search = "", page = 1, limit = 20 } = {}) {
    const term = normalized(search);
    if (term.length < 2) throw fail("Enter at least two characters to search students.", 400);
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filter = {
      role: "student",
      $or: [
        { universityId: new RegExp(escaped, "i") },
        { fullName: new RegExp(escaped, "i") },
      ],
    };
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const [rows, total] = await Promise.all([
      Registry.find(filter)
        .select("universityId fullName department semester status")
        .sort({ fullName: 1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
      Registry.countDocuments(filter),
    ]);
    return {
      data: rows,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  },

};
