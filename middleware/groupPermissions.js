import Group from "../model/Group.js";
import ModerationLog from "../model/ModerationLog.js";
import { ensureUserGroups, isUserEligibleForGroup } from "../services/groupProvisioning.js";

/**
 * SECURITY: "Never trust frontend roles/permissions. Validate every API."
 * Every mutating route in groupRoutes.js goes through one of these, so a permission
 * decision is made exactly once, server-side, from the DB state — never from req.body
 * or any client-supplied role field.
 */

// Attaches req.group and req.membership (or 403s if the user isn't an active member).
export const requireActiveMembership = async (req, res, next) => {
  try {
    let group = await Group.findById(req.params.groupId || req.params.id);
    if (!group) return res.status(404).json({ success: false, message: "Group not found" });

    const isUniversityAdmin = req.user.role === "admin";
    let membership = group.findMember(req.user._id);

    if (!isUniversityAdmin && !(await isUserEligibleForGroup(req.user, group))) {
      return res.status(403).json({ success: false, message: "You are not eligible to access this group" });
    }
    if (!membership && !isUniversityAdmin) {
      await ensureUserGroups(req.user);
      group = await Group.findById(req.params.groupId || req.params.id);
      membership = group?.findMember(req.user._id);
    }
    if (!membership && !isUniversityAdmin) {
      return res.status(403).json({ success: false, message: "You are not a member of this group" });
    }
    if (membership && ["banned", "suspended"].includes(membership.status) && !isUniversityAdmin) {
      return res.status(403).json({ success: false, message: "Your access to this group is restricted" });
    }

    req.group = group;
    req.membership = membership;
    req.isUniversityAdmin = isUniversityAdmin;
    next();
  } catch (err) {
    res.status(500).json({ success: false, message: "Permission check failed", error: err.message });
  }
};

const hasLevel = (req, level) => {
  if (req.isUniversityAdmin) return true;
  if (!req.membership) return false;
  if (level === "announcement_admin") {
    return ["announcement_admin", "group_admin"].includes(req.membership.adminLevel);
  }
  if (level === "group_admin") {
    return req.membership.adminLevel === "group_admin";
  }
  return false;
};

// Level 1 or Level 2 required (sending/pinning/editing-own/deleting-own announcements).
export const requireAnnouncementAdmin = (req, res, next) => {
  if (!hasLevel(req, "announcement_admin")) {
    return res.status(403).json({ success: false, message: "Announcement admin permission required" });
  }
  next();
};

// Level 2 only (member management, permissions, moderation, settings).
export const requireGroupAdmin = (req, res, next) => {
  if (!hasLevel(req, "group_admin")) {
    return res.status(403).json({ success: false, message: "Group administrator permission required" });
  }
  next();
};

// Blocks muted/suspended/banned members from writing anything, even requests.
export const requireCanParticipate = (req, res, next) => {
  if (req.isUniversityAdmin) return next();
  const status = req.membership?.status || "active";
  if (status !== "active") {
    return res.status(403).json({ success: false, message: `You are currently ${status} in this group` });
  }
  next();
};

// Best-effort request metadata for the moderation log — never blocks the request.
export const logAction = async ({ req, groupId, action, targetUserId = null, details = {} }) => {
  try {
    await ModerationLog.create({
      groupId,
      actorId: req.user._id,
      action,
      targetUserId,
      details,
      ip: req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.ip,
      device: req.headers["user-agent"],
    });
  } catch (err) {
    // Logging must never break the primary action.
    console.error("Failed to write moderation log:", err.message);
  }
};