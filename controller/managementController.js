import Group from "../model/Group.js";
import ModerationLog from "../model/ModerationLog.js";
import Message from "../model/message.js";
import MessageRequest from "../model/messageRequest.js";
import { enrichAuthor } from "../services/communityHelpers.js";
import { logAction } from "../middleware/groupPermissions.js";
import { getSocketEmitter } from "../socket/socketEmitter.js";

/**
 * Everything in this file is mounted behind requireActiveMembership + requireGroupAdmin
 * (Level 2 only — see routes/groupRoutes.js). This is the "Management" tab's backend:
 * Announcements (handled by MessageController), Pending/Resolved Requests (handled by
 * MessageRequestController), Broadcast Notifications, Group Settings, Moderation Log,
 * Member Management, Roles & Permissions, Reports.
 */

const findMemberOrThrow = (group, userId) => {
  const member = group.findMember(userId);
  if (!member) {
    const err = new Error("User is not a member of this group");
    err.status = 404;
    throw err;
  }
  return member;
};

/* ---------- Roles & Permissions ---------- */

export const grantAnnouncementPermission = async (req, res) => {
  try {
    const member = findMemberOrThrow(req.group, req.params.userId);
    member.adminLevel = "announcement_admin";
    await req.group.save();
    await logAction({ req, groupId: req.group._id, action: "grant_announcement_permission", targetUserId: req.params.userId });

    // Emit socket event for real-time update
    const socketEmitter = getSocketEmitter();
    if (socketEmitter) {
      socketEmitter.emitGroupMemberAdminLevelChanged({
        groupId: req.group._id.toString(),
        userId: req.params.userId,
        adminLevel: "announcement_admin"
      });
    }

    res.json({ success: true, message: "Announcement permission granted" });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

export const revokeAnnouncementPermission = async (req, res) => {
  try {
    const member = findMemberOrThrow(req.group, req.params.userId);
    if (member.adminLevel === "announcement_admin") member.adminLevel = null;
    await req.group.save();
    await logAction({ req, groupId: req.group._id, action: "revoke_announcement_permission", targetUserId: req.params.userId });

    // Emit socket event for real-time update
    const socketEmitter = getSocketEmitter();
    if (socketEmitter) {
      socketEmitter.emitGroupMemberAdminLevelChanged({
        groupId: req.group._id.toString(),
        userId: req.params.userId,
        adminLevel: null
      });
    }

    res.json({ success: true, message: "Announcement permission revoked" });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

export const addGroupAdmin = async (req, res) => {
  try {
    const member = findMemberOrThrow(req.group, req.params.userId);
    member.adminLevel = "group_admin";
    await req.group.save();
    await logAction({ req, groupId: req.group._id, action: "add_group_admin", targetUserId: req.params.userId });

    // Emit socket event for real-time update
    const socketEmitter = getSocketEmitter();
    if (socketEmitter) {
      socketEmitter.emitGroupMemberAdminLevelChanged({
        groupId: req.group._id.toString(),
        userId: req.params.userId,
        adminLevel: "group_admin"
      });
    }

    res.json({ success: true, message: "Group administrator added" });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

export const removeGroupAdmin = async (req, res) => {
  try {
    const remainingGroupAdmins = req.group.members.filter(
      (m) => m.adminLevel === "group_admin" && m.user.toString() !== req.params.userId
    );
    if (remainingGroupAdmins.length === 0) {
      return res.status(400).json({ success: false, message: "A group must always keep at least one Group Administrator" });
    }
    const member = findMemberOrThrow(req.group, req.params.userId);
    member.adminLevel = null;
    await req.group.save();
    await logAction({ req, groupId: req.group._id, action: "remove_group_admin", targetUserId: req.params.userId });

    // Emit socket event for real-time update
    const socketEmitter = getSocketEmitter();
    if (socketEmitter) {
      socketEmitter.emitGroupMemberAdminLevelChanged({
        groupId: req.group._id.toString(),
        userId: req.params.userId,
        adminLevel: null
      });
    }

    res.json({ success: true, message: "Group administrator removed" });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

/* ---------- Member moderation ---------- */

const setStatus = (action) => async (req, res) => {
  try {
    const member = findMemberOrThrow(req.group, req.params.userId);
    const statusMap = {
      mute_member: "muted",
      suspend_member: "suspended",
      ban_member: "banned",
      unmute_member: "active",
      unsuspend_member: "active",
      unban_member: "active",
    };
    member.status = statusMap[action];
    if (action === "mute_member" && req.body.mutedUntil) member.mutedUntil = new Date(req.body.mutedUntil);
    if (action.startsWith("un")) member.mutedUntil = null;
    await req.group.save();

    await logAction({ req, groupId: req.group._id, action, targetUserId: req.params.userId, details: req.body });

    // Emit socket event for real-time update
    const socketEmitter = getSocketEmitter();
    if (socketEmitter) {
      socketEmitter.emitGroupMemberStatusChanged({
        groupId: req.group._id.toString(),
        userId: req.params.userId,
        status: member.status
      });
    }

    res.json({ success: true, message: `Member status updated to ${member.status}` });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

export const muteMember = setStatus("mute_member");
export const unmuteMember = setStatus("unmute_member");
export const suspendMember = setStatus("suspend_member");
export const unsuspendMember = setStatus("unsuspend_member");
export const banMember = setStatus("ban_member");
export const unbanMember = setStatus("unban_member");

export const removeMember = async (req, res) => {
  try {
    req.group.members = req.group.members.filter((m) => m.user.toString() !== req.params.userId);
    req.group.stats.memberCount = req.group.members.length;
    await req.group.save();
    await logAction({ req, groupId: req.group._id, action: "remove_member", targetUserId: req.params.userId });

    // Emit socket event for real-time update
    const socketEmitter = getSocketEmitter();
    if (socketEmitter) {
      socketEmitter.emitGroupMemberRemoved({
        groupId: req.group._id.toString(),
        userId: req.params.userId
      });
    }

    res.json({ success: true, message: "Member removed from group" });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to remove member", error: err.message });
  }
};

/* ---------- Broadcast Notifications ---------- */

export const broadcastNotification = async (req, res) => {
  try {
    const { title, body } = req.body;
    if (!title?.trim() || !body?.trim()) {
      return res.status(400).json({ success: false, message: "Title and body are required" });
    }

    const recipientIds = req.group.members.filter((m) => m.status === "active").map((m) => m.user);
    await notifyUsers({
      userIds: recipientIds,
      type: NOTIFICATION_TYPES.NEW_ANNOUNCEMENT,
      title,
      body,
      data: { groupId: req.group._id.toString(), broadcast: "true" },
    });

    await logAction({ req, groupId: req.group._id, action: "broadcast_notification", details: { title, body } });
    res.json({ success: true, message: "Broadcast sent", recipientCount: recipientIds.length });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to send broadcast", error: err.message });
  }
};

/* ---------- Moderation Log ---------- */

export const getModerationLog = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit, 10) || 25, 100);

    const logs = await ModerationLog.find({ groupId: req.group._id })
      .populate("actorId", "name photo role")
      .populate("targetUserId", "name photo role")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

    const total = await ModerationLog.countDocuments({ groupId: req.group._id });
    res.json({ success: true, logs, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to fetch moderation log", error: err.message });
  }
};

/* ---------- Reports ---------- */

export const getGroupReports = async (req, res) => {
  try {
    const groupId = req.group._id;
    const [messageCount, pendingRequests, resolvedRequests, activeMembers, mutedOrSuspended] = await Promise.all([
      Message.countDocuments({ groupId, isDeleted: false }),
      MessageRequest.countDocuments({ groupId, status: { $in: ["pending", "under_review"] } }),
      MessageRequest.countDocuments({ groupId, status: { $in: ["approved", "rejected"] } }),
      Promise.resolve(req.group.members.filter((m) => m.status === "active").length),
      Promise.resolve(req.group.members.filter((m) => m.status !== "active").length),
    ]);

    res.json({
      success: true,
      report: {
        memberCount: req.group.stats.memberCount,
        activeMembers,
        mutedOrSuspended,
        messageCount,
        pendingRequests,
        resolvedRequests,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to generate report", error: err.message });
  }
};