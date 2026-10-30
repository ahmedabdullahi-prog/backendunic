import Role from "../model/userrole.js";

export const FIXED_ROLES = ["student", "teacher", "admin", "librarian"];

export const USER_FEATURE_KEYS = [
  "reservation.create",
  "reservation.reschedule",
  "reservation.cancel",
  "book.borrow",
  "exam.take",
  "lab.access",
  "qr.scan",
];

export const LIBRARIAN_PERMISSION_ALLOWLIST = new Set([
  "book.view",
  "book.create",
  "book.edit",
  "book.delete",
  "book.borrow",
  "seat.view",
  "seat.create",
  "seat.edit",
  "seat.manage",
  "reservation.view",
  "reservation.view.all",
  "student.view.library",
  "checkin.manage",
  "qr.view",
  "qr.scan",
  "qr.manage",
]);

// ─── Permission Cache (in-memory, refreshed on each request for now) ──────────
const permissionCache = new Map();
const CACHE_TTL = 60 * 1000; // 1 minute

export const getCachedPermissions = async (roleName) => {
  const cached = permissionCache.get(roleName);
  if (cached && Date.now() - cached.at < CACHE_TTL) {
    return cached.permissions;
  }

  const role = await Role.findOne({ name: roleName }).lean();
  if (!role) return [];

  permissionCache.set(roleName, {
    permissions: role.permissions,
    at: Date.now(),
  });

  return role.permissions;
};

/** Apply per-user overrides: false removes, true adds */
export const applyPermissionOverrides = (basePermissions = [], overrides) => {
  if (!overrides) return [...basePermissions];
  const set = new Set(basePermissions);
  const entries =
    overrides instanceof Map
      ? [...overrides.entries()]
      : Object.entries(overrides || {});

  for (const [key, allowed] of entries) {
    if (allowed === false) set.delete(key);
    else if (allowed === true) set.add(key);
  }
  return [...set];
};

export const getEffectivePermissions = async (user) => {
  const base = await getCachedPermissions(user.role);
  const permissions = applyPermissionOverrides(base, user.permissionOverrides);
  if (user.role !== "librarian") return permissions;
  return permissions.filter((permission) =>
    LIBRARIAN_PERMISSION_ALLOWLIST.has(permission)
  );
};

export const invalidateRoleCache = (roleName) => {
  permissionCache.delete(roleName);
};

export const requirePermission = (...permissions) => {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        message: "Not authorized",
        code: "error_not_authorized",
      });
    }

    const userPermissions = await getEffectivePermissions(req.user);

    const ok = permissions.some((p) => userPermissions.includes(p));

    if (!ok) {
      return res.status(403).json({
        message: "Forbidden",
        required: permissions,
      });
    }

    req.userPermissions = userPermissions;
    next();
  };
};

export const requireAllPermissions = (...requiredPermissions) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({
          message: "Not authorized",
          code: "error_not_authorized",
        });
      }

      const userPermissions = await getEffectivePermissions(req.user);

      const hasAll = requiredPermissions.every((p) =>
        userPermissions.includes(p)
      );

      if (!hasAll) {
        return res.status(403).json({
          message: "You do not have permission to perform this action",
          code: "error_forbidden",
        });
      }

      req.userPermissions = userPermissions;
      next();
    } catch (err) {
      console.error("requireAllPermissions error:", err);
      res.status(500).json({ message: "Authorization error" });
    }
  };
};

export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        message: "Not authorized",
        code: "error_not_authorized",
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        message: "Access denied. Insufficient role.",
        code: "error_forbidden",
        required: roles,
        userRole: req.user.role,
      });
    }

    next();
  };
};

export const userHasPermission = async (user, permission) => {
  const permissions = await getEffectivePermissions(user);
  return permissions.includes(permission);
};
