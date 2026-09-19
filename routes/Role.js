/**
 * Role & Permission Routes
 * Mount at: /api/admin/roles
 *
 * All routes require: protect + authorize("admin")
 * Already applied globally in adminRoutes.js via:
 *   roleRoutes.use(protect)
 *   roleRoutes.use(authorize("admin"))
 *
 * To add these routes to adminRoutes.js:
 *   import roleRoutes from "./role.routes.js";
 *   adminRoutes.use("/roles", roleRoutes);
 *
 * NOTE: createRole (POST /) and deleteRole (DELETE /:id) are fully wired up
 * here already — no route changes were needed to support custom roles
 * (e.g. "guest") or safe role deletion. Only the model + controller needed
 * updates (see userrole.js and RoleController.js).
 */

import express from "express";
import {
  listRoles,
  getRole,
  createRole,
  updateRole,
  updateRolePermissions,
  deleteRole,
  getRoleUsers,
  listAllPermissions,
} from "../controller/RoleController.js";

const roleRoutes = express.Router();

// Permission registry (for UI to know all possible permissions)
roleRoutes.get("/permissions", listAllPermissions);

// Role CRUD
roleRoutes.get("/", listRoles);
roleRoutes.get("/:id", getRole);
roleRoutes.post("/", createRole);
roleRoutes.put("/:id", updateRole);
roleRoutes.patch("/:id/permissions", updateRolePermissions);
roleRoutes.delete("/:id", deleteRole);

// Users in a role
roleRoutes.get("/:id/users", getRoleUsers);

export default roleRoutes;