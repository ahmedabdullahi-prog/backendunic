import Role, { ALL_PERMISSIONS } from "../model/userrole.js";
import User from "../model/User.js";
import AuditLog from "../model/AuditLog.js";
import { invalidateRoleCache } from "../middleware/Rbac.js";
import { catchAsync } from "../utils/catchAsync.js";
import { sendSuccess } from "../utils/apiResponse.js";

// ─── GET /api/admin/roles ─────────────────────────────────────────────────────
export const listRoles = catchAsync(async (req, res) => {
  const FIXED = ["student", "teacher", "admin", "librarian"];
  const roles = await Role.find({ name: { $in: FIXED } })
    .populate("userCount")
    .sort({ createdAt: 1 })
    .lean({ virtuals: true });

  sendSuccess(res, { roles });
});

// ─── GET /api/admin/roles/permissions ────────────────────────────────────────
export const listAllPermissions = catchAsync(async (req, res) => {
  // Group permissions by category for the UI
  const grouped = ALL_PERMISSIONS.reduce((acc, perm) => {
    const [category] = perm.split(".");
    if (!acc[category]) acc[category] = [];
    acc[category].push(perm);
    return acc;
  }, {});

  sendSuccess(res, { permissions: ALL_PERMISSIONS, grouped });
});

// ─── GET /api/admin/roles/:id ─────────────────────────────────────────────────
export const getRole = catchAsync(async (req, res) => {
  const role = await Role.findById(req.params.id)
    .populate("userCount")
    .lean({ virtuals: true });

  if (!role) {
    return res.status(404).json({ message: "Role not found", code: "error_role_not_found" });
  }

  sendSuccess(res, { role });
});

// ─── POST /api/admin/roles ────────────────────────────────────────────────────
// Creates a brand-new custom role (e.g. "guest", "moderator"). Roles are no
// longer limited to the original 4 — any admin can add one from the UI.
// ─── POST /api/admin/roles ────────────────────────────────────────────────────
// Custom roles are locked — only the four system roles are allowed.
export const createRole = catchAsync(async (req, res) => {
  return res.status(403).json({
    message: "Custom roles are disabled. Only student, teacher, admin, and librarian are allowed.",
    code: "error_roles_locked",
    allowedRoles: ["student", "teacher", "admin", "librarian"],
  });
});

// ─── PUT /api/admin/roles/:id ─────────────────────────────────────────────────
export const updateRole = catchAsync(async (req, res) => {
  const FIXED = ["student", "teacher", "admin", "librarian"];
  const { label, description, permissions, color } = req.body;

  const role = await Role.findById(req.params.id);
  if (!role) {
    return res.status(404).json({ message: "Role not found" });
  }

  if (!FIXED.includes(role.name)) {
    return res.status(403).json({
      message: "Only the four system roles can be updated.",
      code: "error_roles_locked",
      allowedRoles: FIXED,
    });
  }

  // Validate permissions
  if (permissions) {
    const invalid = permissions.filter((p) => !ALL_PERMISSIONS.includes(p));
    if (invalid.length > 0) {
      return res.status(400).json({
        message: `Invalid permissions: ${invalid.join(", ")}`,
        code: "error_invalid_permissions",
      });
    }
    role.permissions = permissions;
  }

  if (label !== undefined) role.label = label;
  if (description !== undefined) role.description = description;
  if (color !== undefined) role.color = color;

  await role.save();

  // Invalidate permission cache for this role
  invalidateRoleCache(role.name);

  await AuditLog.create({
    userId: req.user._id,
    action: "role_updated",
    details: { roleId: role._id, roleName: role.name, updatedFields: Object.keys(req.body) },
    performedBy: req.user._id,
  });

  sendSuccess(res, { role, message: "Role updated successfully" });
});

// ─── PATCH /api/admin/roles/:id/permissions ───────────────────────────────────
// Granular permission toggle endpoint for the Permissions Editor UI
export const updateRolePermissions = catchAsync(async (req, res) => {
  const { permissions } = req.body;

  if (!Array.isArray(permissions)) {
    return res.status(400).json({ message: "permissions must be an array" });
  }

  const invalid = permissions.filter((p) => !ALL_PERMISSIONS.includes(p));
  if (invalid.length > 0) {
    return res.status(400).json({
      message: `Invalid permissions: ${invalid.join(", ")}`,
      code: "error_invalid_permissions",
    });
  }

  const role = await Role.findById(req.params.id);
  if (!role) {
    return res.status(404).json({ message: "Role not found" });
  }

  const FIXED = ["student", "teacher", "admin", "librarian"];
  if (!FIXED.includes(role.name)) {
    return res.status(403).json({
      message: "Only the four system roles can be updated.",
      code: "error_roles_locked",
      allowedRoles: FIXED,
    });
  }

  const previousPermissions = [...role.permissions];
  role.permissions = permissions;
  await role.save();

  invalidateRoleCache(role.name);

  await AuditLog.create({
    userId: req.user._id,
    action: "role_permissions_updated",
    details: {
      roleId: role._id,
      roleName: role.name,
      added: permissions.filter((p) => !previousPermissions.includes(p)),
      removed: previousPermissions.filter((p) => !permissions.includes(p)),
    },
    performedBy: req.user._id,
  });

  sendSuccess(res, { role, message: "Permissions updated successfully" });
});

// ─── DELETE /api/admin/roles/:id ──────────────────────────────────────────────
// Deleting a role ONLY reassigns users who currently hold *that exact role*
// to "student". Users in every other role are completely untouched — the
// query below is scoped to { role: role.name }, so there is no way for this
// to bleed into other roles' users.
export const deleteRole = catchAsync(async (req, res) => {
  return res.status(403).json({
    message: "Deleting roles is disabled. Only student, teacher, admin, and librarian exist.",
    code: "error_roles_locked",
    allowedRoles: ["student", "teacher", "admin", "librarian"],
  });
});

// ─── GET /api/admin/roles/:id/users ──────────────────────────────────────────
export const getRoleUsers = catchAsync(async (req, res) => {
  const role = await Role.findById(req.params.id);
  if (!role) {
    return res.status(404).json({ message: "Role not found" });
  }

  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const skip = (page - 1) * limit;

  const [users, total] = await Promise.all([
    User.find({ role: role.name })
      .select("name fullName email role accountStatus avatar universityId createdAt lastLogin")
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments({ role: role.name }),
  ]);

  sendSuccess(res, {
    users,
    pagination: {
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
    },
  });
});