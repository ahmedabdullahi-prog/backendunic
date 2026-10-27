import Message from "../model/message.js";
import { enrichAuthor } from "../services/communityHelpers.js";
import { logAction } from "../middleware/groupPermissions.js";
import { notifyGroupAnnouncement } from "../services/notificationService.js";

const USER_POPULATE = "name photo role department universityId office";

const ALLOWED_ATTACHMENT_KINDS = ["image", "pdf", "word", "zip", "source_code", "voice", "file"];

const formatMessage = async (message) => ({
  ...message,
  authorId: await enrichAuthor(message.authorId),
  seenCount: message.seenBy?.length || 0,
  likeCount: message.likedBy?.length || 0,
});

/** Messages tab — paginated announcement list, pinned first. */
export const getGroupMessages = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);
    const skip = (page - 1) * limit;

    const messages = await Message.find({ groupId: req.group._id, isDeleted: false })
      .populate("authorId", USER_POPULATE)
      .sort({ isPinned: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await Message.countDocuments({ groupId: req.group._id, isDeleted: false });

    const formattedMessages = messages.map(async (m) => {
      const formatted = await formatMessage(m);
      // Add whether current user has liked this message
      formatted.userLiked = m.likedBy?.some((l) => l.user.toString() === req.user._id.toString()) || false;
      // Don't send the full likedBy array, just the count
      delete formatted.likedBy;
      return formatted;
    });

    res.json({
      success: true,
      messages: await Promise.all(formattedMessages),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to fetch messages", error: err.message });
  }
};

/** Send announcement. Route is gated by requireAnnouncementAdmin + requireCanParticipate. */
export const sendMessage = async (req, res) => {
  try {
    const { text, attachments, meetingLink, whiteboardLink, codingLabLink, examLink } = req.body;

    if (text !== undefined && (typeof text !== "string" || text.length > 10000)) {
      return res.status(400).json({ success: false, message: "Message text must be a string under 10,000 characters" });
    }
    if (attachments !== undefined && !Array.isArray(attachments)) {
      return res.status(400).json({ success: false, message: "Attachments must be a list" });
    }
    if (!text?.trim() && !attachments?.length && !meetingLink && !whiteboardLink && !codingLabLink && !examLink) {
      return res.status(400).json({ success: false, message: "Announcement cannot be empty" });
    }

    const cleanAttachments = (attachments || []).filter(
      (attachment) => attachment && ALLOWED_ATTACHMENT_KINDS.includes(attachment.kind)
    );

    const message = await Message.create({
      groupId: req.group._id,
      authorId: req.user._id,
      text: text || "",
      attachments: cleanAttachments,
      meetingLink,
      whiteboardLink,
      codingLabLink,
      examLink,
    });

    req.group.stats.messageCount = (req.group.stats.messageCount || 0) + 1;
    await req.group.save();

    await logAction({ req, groupId: req.group._id, action: "send_announcement", details: { messageId: message._id } });

    const populated = await Message.findById(message._id).populate("authorId", USER_POPULATE).lean();
    await notifyGroupAnnouncement(req.group, message, "general");

    res.status(201).json({ success: true, message: await formatMessage(populated) });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to send announcement", error: err.message });
  }
};

const requireOwnOrGroupAdmin = (req, message) => {
  const isAuthor = message.authorId.toString() === req.user._id.toString();
  const isGroupAdmin = req.isUniversityAdmin || req.membership?.adminLevel === "group_admin";
  // Level 1 (announcement_admin) may only edit/delete/pin THEIR OWN announcements.
  return isGroupAdmin || (isAuthor && req.membership?.adminLevel === "announcement_admin");
};

export const pinMessage = async (req, res) => {
  try {
    const message = await Message.findOne({ _id: req.params.messageId, groupId: req.group._id });
    if (!message) return res.status(404).json({ success: false, message: "Message not found" });
    if (!requireOwnOrGroupAdmin(req, message)) {
      return res.status(403).json({ success: false, message: "You cannot pin this announcement" });
    }

    message.isPinned = !message.isPinned;
    await message.save();
    await logAction({
      req,
      groupId: req.group._id,
      action: "pin_announcement",
      details: { messageId: message._id, pinned: message.isPinned },
    });

    res.json({ success: true, message });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to pin announcement", error: err.message });
  }
};

export const editMessage = async (req, res) => {
  try {
    const message = await Message.findOne({ _id: req.params.messageId, groupId: req.group._id });
    if (!message) return res.status(404).json({ success: false, message: "Message not found" });
    if (!requireOwnOrGroupAdmin(req, message)) {
      return res.status(403).json({ success: false, message: "You cannot edit this announcement" });
    }

    const { text, attachments } = req.body;
    if (text !== undefined) message.text = text;
    if (attachments !== undefined) {
      message.attachments = attachments.filter((a) => ALLOWED_ATTACHMENT_KINDS.includes(a.kind));
    }
    message.editedAt = new Date();
    await message.save();

    await logAction({ req, groupId: req.group._id, action: "edit_announcement", details: { messageId: message._id } });
    res.json({ success: true, message });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to edit announcement", error: err.message });
  }
};

export const deleteMessage = async (req, res) => {
  try {
    const message = await Message.findOne({ _id: req.params.messageId, groupId: req.group._id });
    if (!message) return res.status(404).json({ success: false, message: "Message not found" });
    if (!requireOwnOrGroupAdmin(req, message)) {
      return res.status(403).json({ success: false, message: "You cannot delete this announcement" });
    }

    message.isDeleted = true;
    await message.save();

    await logAction({ req, groupId: req.group._id, action: "delete_announcement", details: { messageId: message._id } });
    res.json({ success: true, message: "Announcement deleted" });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to delete announcement", error: err.message });
  }
};

/** Read-receipt tracking that powers "Seen by N students" in the UI. */
export const markMessageSeen = async (req, res) => {
  try {
    const message = await Message.findOne({ _id: req.params.messageId, groupId: req.group._id });
    if (!message) return res.status(404).json({ success: false, message: "Message not found" });

    const alreadySeen = message.seenBy.some((s) => s.user.toString() === req.user._id.toString());
    if (!alreadySeen) {
      message.seenBy.push({ user: req.user._id, seenAt: new Date() });
      await message.save();
    }

    res.json({ success: true, seenCount: message.seenBy.length });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to mark as seen", error: err.message });
  }
};

/** Like an announcement. */
export const likeMessage = async (req, res) => {
  try {
    const message = await Message.findOne({ _id: req.params.messageId, groupId: req.group._id });
    if (!message) return res.status(404).json({ success: false, message: "Message not found" });

    const alreadyLiked = message.likedBy.some((l) => l.user.toString() === req.user._id.toString());
    if (!alreadyLiked) {
      message.likedBy.push({ user: req.user._id, likedAt: new Date() });
      await message.save();
    }

    res.json({ success: true, likeCount: message.likedBy.length, liked: true });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to like announcement", error: err.message });
  }
};

/** Unlike an announcement. */
export const unlikeMessage = async (req, res) => {
  try {
    const message = await Message.findOne({ _id: req.params.messageId, groupId: req.group._id });
    if (!message) return res.status(404).json({ success: false, message: "Message not found" });

    message.likedBy = message.likedBy.filter((l) => l.user.toString() !== req.user._id.toString());
    await message.save();

    res.json({ success: true, likeCount: message.likedBy.length, liked: false });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to unlike announcement", error: err.message });
  }
};