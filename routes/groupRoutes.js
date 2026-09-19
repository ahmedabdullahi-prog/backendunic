import express from "express";
import { protect } from "../middleware/AuthMiddleware.js"; // ASSUMPTION — swap for your actual auth middleware
import {
  requireActiveMembership,
  requireAnnouncementAdmin,
  requireGroupAdmin,
  requireCanParticipate,
} from "../middleware/groupPermissions.js";

import { getMyGroups, getGroup, searchGroups, getGroupMembers, updateGroupInfo, listDepartments } from "../controller/GroupController.js";

import {
  getGroupMessages,
  sendMessage,
  pinMessage,
  editMessage,
  deleteMessage,
  markMessageSeen,
  likeMessage,
  unlikeMessage,
} from "../controller/messageController.js";

import {
  submitMessageRequest,
  getPendingRequests,
  getResolvedRequests,
  approveMessageRequest,
  rejectMessageRequest,
  getMyRequests,
} from "../controller/messageRequestController.js";

import {
  grantAnnouncementPermission,
  revokeAnnouncementPermission,
  addGroupAdmin,
  removeGroupAdmin,
  muteMember,
  unmuteMember,
  suspendMember,
  unsuspendMember,
  banMember,
  unbanMember,
  removeMember,
  broadcastNotification,
  getModerationLog,
  getGroupReports,
} from "../controller/managementController.js";

const router = express.Router();
router.use(protect);

/* Sidebar / discovery — no group-scoped param, so no requireActiveMembership needed */
router.get("/mine", getMyGroups);
router.get("/search", searchGroups);
router.get("/departments", listDepartments);

/* Every :groupId route below first confirms active, non-banned/suspended membership */
router.use("/:groupId", requireActiveMembership);
router.use("/:id", requireActiveMembership); // getGroup uses :id — keep both param names in sync

router.get("/:id", getGroup);
router.get("/:groupId/members", getGroupMembers);
router.patch("/:groupId", requireGroupAdmin, updateGroupInfo); // Info tab edit — Level 2 only

/* ---------- Messages tab ---------- */
router.get("/:groupId/messages", getGroupMessages);
router.post("/:groupId/messages", requireCanParticipate, requireAnnouncementAdmin, sendMessage);
router.patch("/:groupId/messages/:messageId/pin", requireCanParticipate, requireAnnouncementAdmin, pinMessage);
router.patch("/:groupId/messages/:messageId", requireCanParticipate, requireAnnouncementAdmin, editMessage);
router.delete("/:groupId/messages/:messageId", requireCanParticipate, requireAnnouncementAdmin, deleteMessage);
router.post("/:groupId/messages/:messageId/seen", markMessageSeen);
router.post("/:groupId/messages/:messageId/like", requireCanParticipate, likeMessage);
router.post("/:groupId/messages/:messageId/unlike", requireCanParticipate, unlikeMessage);

/* ---------- Student message requests ---------- */
router.post("/:groupId/requests", requireCanParticipate, submitMessageRequest);
router.get("/:groupId/requests/mine", getMyRequests);

/* ---------- Management tab (Level 2 / group_admin only) ---------- */
router.get("/:groupId/management/requests/pending", requireGroupAdmin, getPendingRequests);
router.get("/:groupId/management/requests/resolved", requireGroupAdmin, getResolvedRequests);
router.post("/:groupId/management/requests/:requestId/approve", requireGroupAdmin, approveMessageRequest);
router.post("/:groupId/management/requests/:requestId/reject", requireGroupAdmin, rejectMessageRequest);

router.post("/:groupId/management/permissions/:userId/announcement/grant", requireGroupAdmin, grantAnnouncementPermission);
router.post("/:groupId/management/permissions/:userId/announcement/revoke", requireGroupAdmin, revokeAnnouncementPermission);
router.post("/:groupId/management/permissions/:userId/group-admin/add", requireGroupAdmin, addGroupAdmin);
router.post("/:groupId/management/permissions/:userId/group-admin/remove", requireGroupAdmin, removeGroupAdmin);

router.post("/:groupId/management/members/:userId/mute", requireGroupAdmin, muteMember);
router.post("/:groupId/management/members/:userId/unmute", requireGroupAdmin, unmuteMember);
router.post("/:groupId/management/members/:userId/suspend", requireGroupAdmin, suspendMember);
router.post("/:groupId/management/members/:userId/unsuspend", requireGroupAdmin, unsuspendMember);
router.post("/:groupId/management/members/:userId/ban", requireGroupAdmin, banMember);
router.post("/:groupId/management/members/:userId/unban", requireGroupAdmin, unbanMember);
router.delete("/:groupId/management/members/:userId", requireGroupAdmin, removeMember);

router.post("/:groupId/management/broadcast", requireGroupAdmin, broadcastNotification);
router.get("/:groupId/management/moderation-log", requireGroupAdmin, getModerationLog);
router.get("/:groupId/management/reports", requireGroupAdmin, getGroupReports);

export default router;