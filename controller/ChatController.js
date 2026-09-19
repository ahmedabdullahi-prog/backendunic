import Conversation from "../model/Conversation.js";
import ChatMessage from "../model/ChatMessage.js";
import User from "../model/User.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { enrichAuthor } from "../services/communityHelpers.js";
import { notifyNewChatMessage } from "../services/notificationService.js";

const USER_POPULATE = "name photo role department universityId studentId isUniversityVerified universityVerified";

const privateKeyFor = (a, b) => [String(a), String(b)].sort().join(":");

const isParticipant = (conversation, userId) =>
  conversation.participants.some((p) => p.user.toString() === userId.toString());

const formatConversation = async (conv, currentUserId) => {
  const populated = await Conversation.findById(conv._id)
    .populate("participants.user", USER_POPULATE)
    .populate("createdBy", USER_POPULATE)
    .lean();

  if (!populated) return null;

  const participants = await Promise.all(
    (populated.participants ?? []).filter((p) => p?.user).map(async (p) => ({
      ...p,
      user: await enrichAuthor(p.user),
    }))
  );

  let displayName = populated.name;
  let displayPhoto = null;
  let otherUser = null;

  if (populated.type === "private") {
    otherUser = participants.find((p) => String(p.user?._id) !== String(currentUserId))?.user;
    if (!otherUser) return null;
    displayName = otherUser?.name ?? "Chat";
    displayPhoto = otherUser?.photo ?? null;
  }

  return {
    ...populated,
    participants,
    displayName,
    displayPhoto,
    otherUser,
  };
};

export const listConversations = async (req, res) => {
  try {
    const { type } = req.query;
    const filter = { "participants.user": req.user._id };
    if (type === "private" || type === "group") filter.type = type;

    const conversations = await Conversation.find(filter)
      .sort({ lastMessageAt: -1, updatedAt: -1 })
      .lean();

    const formatted = await Promise.all(
      conversations.map((c) => formatConversation(c, req.user._id))
    );

    res.json({ success: true, conversations: formatted.filter(Boolean) });
  } catch (err) {
    console.error("listConversations error:", err);
    res.status(500).json({ success: false, message: "Failed to load chats", error: err.message });
  }
};

export const getOrCreatePrivate = async (req, res) => {
  try {
    const recipientId = req.params.userId;
    if (recipientId === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: "Cannot chat with yourself" });
    }

    const recipient = await User.findById(recipientId).select(USER_POPULATE);
    if (!recipient || recipient.deletedAt) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const key = privateKeyFor(req.user._id, recipientId);
    let conversation = await Conversation.findOne({ privateKey: key });

    if (!conversation) {
      conversation = await Conversation.create({
        type:         "private",
        privateKey:   key,
        createdBy:    req.user._id,
        participants: [{ user: req.user._id }, { user: recipientId }],
        lastMessageAt: new Date(),
      });
    }

    const formatted = await formatConversation(conversation, req.user._id);
    res.json({ success: true, conversation: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to start chat", error: err.message });
  }
};

export const createGroup = async (req, res) => {
  try {
    const { name, participantIds, semesterTag } = req.body;
    if (!name?.trim()) {
      return res.status(400).json({ success: false, message: "Group name is required" });
    }

    const ids = new Set([req.user._id.toString(), ...(participantIds ?? []).map(String)]);
    const conversation = await Conversation.create({
      type:          "group",
      name:          name.trim(),
      semesterTag:   semesterTag?.trim() || null,
      createdBy:     req.user._id,
      participants:  [...ids].map((id) => ({ user: id })),
      lastMessageAt: new Date(),
    });

    const formatted = await formatConversation(conversation, req.user._id);
    res.status(201).json({ success: true, conversation: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to create group", error: err.message });
  }
};

export const getMessages = async (req, res) => {
  try {
    const conversation = await Conversation.findById(req.params.id);
    if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found" });
    if (!isParticipant(conversation, req.user._id)) {
      return res.status(403).json({ success: false, message: "Not a participant" });
    }

    const messages = await ChatMessage.find({ conversation: conversation._id })
      .sort({ createdAt: 1 })
      .limit(200)
      .populate("sender", USER_POPULATE)
      .lean();

    const enriched = await Promise.all(
      messages.map(async (m) => ({ ...m, sender: await enrichAuthor(m.sender) }))
    );

    res.json({ success: true, messages: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load messages", error: err.message });
  }
};

export const sendMessage = async (req, res) => {
  try {
    const { text } = req.body;
    if (!text?.trim()) {
      return res.status(400).json({ success: false, message: "Message cannot be empty" });
    }

    const conversation = await Conversation.findById(req.params.id);
    if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found" });
    if (!isParticipant(conversation, req.user._id)) {
      return res.status(403).json({ success: false, message: "Not a participant" });
    }

    const message = await ChatMessage.create({
      conversation: conversation._id,
      sender:       req.user._id,
      text:         text.trim(),
      readBy:       [req.user._id],
    });

    conversation.lastMessage   = text.trim().slice(0, 500);
    conversation.lastMessageAt = new Date();
    await conversation.save();

    const populated = await message.populate("sender", USER_POPULATE);
    const payload = {
      ...populated.toObject(),
      sender: await enrichAuthor(populated.sender),
      conversationId: conversation._id.toString(),
    };

    socketEmitter.emitChatMessage(conversation._id.toString(), payload);

    await notifyNewChatMessage(conversation, message, payload.sender?.name);

    res.status(201).json({ success: true, message: payload });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to send message", error: err.message });
  }
};
