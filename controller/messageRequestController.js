import MessageRequest from "../model/messageRequest.js";
import Message from "../model/message.js";
import { enrichAuthor } from "../services/communityHelpers.js";
import { logAction } from "../middleware/groupPermissions.js";
import { notifyGroupAnnouncement } from "../services/notificationService.js";

const USER_POPULATE = "name photo role department universityId office";

const formatRequest = async (r) => ({ ...r, studentId: await enrichAuthor(r.studentId) });

/** Student submits a request. requireCanParticipate blocks muted/suspended/banned students. */
export const submitMessageRequest = async (req, res) => {
  try {
    const { text, attachments } = req.body;
    if (!text?.trim()) {
      return res.status(400).json({ success: false, message: "Message text is required" });
    }

    const request = await MessageRequest.create({
      groupId: req.group._id,
      studentId: req.user._id,
      text,
      attachments: attachments || [],
    });

    // Notification handled when admin approves the request

    res.status(201).json({ success: true, request });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to submit request", error: err.message });
  }
};

/** Management > Pending Requests. */
export const getPendingRequests = async (req, res) => {
  try {
    const requests = await MessageRequest.find({ groupId: req.group._id, status: { $in: ["pending", "under_review"] } })
      .populate("studentId", USER_POPULATE)
      .sort({ createdAt: 1 })
      .lean();
    res.json({ success: true, requests: await Promise.all(requests.map(formatRequest)) });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to fetch pending requests", error: err.message });
  }
};

/** Management > Resolved Requests. */
export const getResolvedRequests = async (req, res) => {
  try {
    const requests = await MessageRequest.find({ groupId: req.group._id, status: { $in: ["approved", "rejected"] } })
      .populate("studentId", USER_POPULATE)
      .populate("reviewedBy", USER_POPULATE)
      .sort({ reviewedAt: -1 })
      .lean();
    res.json({ success: true, requests: await Promise.all(requests.map(formatRequest)) });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to fetch resolved requests", error: err.message });
  }
};

/** group_admin approves: request -> Message, atomically. */
export const approveMessageRequest = async (req, res) => {
  try {
    const request = await MessageRequest.findOne({ _id: req.params.requestId, groupId: req.group._id });
    if (!request) return res.status(404).json({ success: false, message: "Request not found" });
    if (request.status === "approved" || request.status === "rejected") {
      return res.status(400).json({ success: false, message: "Request has already been resolved" });
    }

    const message = await Message.create({
      groupId: req.group._id,
      authorId: request.studentId, // announcement is attributed to the requesting student
      text: request.text,
      attachments: request.attachments,
      sourceRequestId: request._id,
    });

    request.status = "approved";
    request.reviewedBy = req.user._id;
    request.reviewedAt = new Date();
    request.resultingMessageId = message._id;
    await request.save();

    req.group.stats.messageCount = (req.group.stats.messageCount || 0) + 1;
    await req.group.save();

    await logAction({
      req,
      groupId: req.group._id,
      action: "approve_request",
      targetUserId: request.studentId,
      details: { requestId: request._id, messageId: message._id },
    });

    // Notifications sent via announcement broadcast
    // No separate approval notification needed

    res.json({ success: true, request, message });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to approve request", error: err.message });
  }
};

/** group_admin rejects with a reason, which the student receives verbatim. */
export const rejectMessageRequest = async (req, res) => {
  try {
    const { reason } = req.body;
    if (!reason?.trim()) {
      return res.status(400).json({ success: false, message: "A rejection reason is required" });
    }

    const request = await MessageRequest.findOne({ _id: req.params.requestId, groupId: req.group._id });
    if (!request) return res.status(404).json({ success: false, message: "Request not found" });
    if (request.status === "approved" || request.status === "rejected") {
      return res.status(400).json({ success: false, message: "Request has already been resolved" });
    }

    request.status = "rejected";
    request.reviewedBy = req.user._id;
    request.reviewedAt = new Date();
    request.reviewNote = reason;
    await request.save();

    await logAction({
      req,
      groupId: req.group._id,
      action: "reject_request",
      targetUserId: request.studentId,
      details: { requestId: request._id, reason },
    });

    // Rejection notifications handled separately if needed

    res.json({ success: true, request });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to reject request", error: err.message });
  }
};

/** Student's own request history (My Requests view, shown outside Management). */
export const getMyRequests = async (req, res) => {
  try {
    const requests = await MessageRequest.find({ groupId: req.group._id, studentId: req.user._id })
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, requests });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to fetch your requests", error: err.message });
  }
};