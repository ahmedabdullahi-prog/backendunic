import Conversation from "../model/Conversation.js";
import ChatMessage from "../model/ChatMessage.js";
import User from "../model/User.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { enrichAuthor } from "../services/communityHelpers.js";
import { notifyNewChatMessage } from "../services/notificationService.js";

const USER_POPULATE = "name photo role department universityId studentId isUniversityVerified universityVerified";

const privateKeyFor = (a, b) => [String(a), String(b)].sort().join(":");
const isObjectId = (value) => typeof value === "string" && /^[a-f\d]{24}$/iu.test(value);
const isValidIdempotencyKey = (value) =>
  typeof value === "string" && value.length > 0 && value.length <= 128 && /^[\w.:-]+$/u.test(value);

const isParticipant = (conversation, userId) =>
  conversation.participants.some((p) => p.user.toString() === userId.toString());

const hasSameUniversityParticipants = async (conversation) => {
  const ids = [...new Set((conversation.participants ?? []).map((p) => String(p.user)))];
  if (!ids.length) return false;

  const users = await User.find({ _id: { $in: ids } })
    .select("_id universityId")
    .lean();

  if (users.length !== ids.length) return false;
  const universities = new Set(
    users.map((user) => String(user.universityId ?? "").trim().toUpperCase())
  );
  return !universities.has("") && universities.size === 1;
};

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
      conversations.map(async (c) =>
        (await hasSameUniversityParticipants(c))
          ? formatConversation(c, req.user._id)
          : null
      )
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
    if (!isObjectId(recipientId)) {
      return res.status(400).json({ success: false, message: "Invalid user ID" });
    }
    if (recipientId === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: "Cannot chat with yourself" });
    }

    const recipient = await User.findById(recipientId).select(USER_POPULATE);
    if (!recipient || recipient.deletedAt) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const key = privateKeyFor(req.user._id, recipientId);
    let conversation = await Conversation.findOne({ privateKey: key });

    if (
      !(await hasSameUniversityParticipants({
        participants: [{ user: req.user._id }, { user: recipientId }],
      }))
    ) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }

    if (!conversation) {
      conversation = await Conversation.create({
        type:         "private",
        privateKey:   key,
        createdBy:    req.user._id,
        participants: [{ user: req.user._id }, { user: recipientId }],
        lastMessageAt: new Date(),
      });
    }

    if (
      !isParticipant(conversation, req.user._id) ||
      !(await hasSameUniversityParticipants(conversation))
    ) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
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

    if (participantIds !== undefined && !Array.isArray(participantIds)) {
      return res.status(400).json({ success: false, message: "Participant IDs must be an array" });
    }

    const ids = new Set([req.user._id.toString(), ...(participantIds ?? []).map(String)]);
    const participants = [...ids].map((id) => ({ user: id }));
    if (!(await hasSameUniversityParticipants({ participants }))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }

    const conversation = await Conversation.create({
      type:          "group",
      name:          name.trim(),
      semesterTag:   semesterTag?.trim() || null,
      createdBy:     req.user._id,
      participants,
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
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid conversation ID" });
    }

    const conversation = await Conversation.findById(req.params.id);
    if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found" });
    if (!isParticipant(conversation, req.user._id)) {
      return res.status(403).json({ success: false, message: "Not a participant" });
    }
    if (!(await hasSameUniversityParticipants(conversation))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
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
    console.error("getMessages error:", err);
    res.status(500).json({ success: false, message: "Failed to load messages" });
  }
};

export const sendMessage = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid conversation ID" });
    }

    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) {
      return res.status(400).json({ success: false, message: "Message cannot be empty" });
    }
    if (text.length > 4000) {
      return res.status(400).json({ success: false, message: "Message cannot exceed 4000 characters" });
    }

    const idempotencyKey = req.get?.("Idempotency-Key") ?? req.headers?.["idempotency-key"];
    if (idempotencyKey !== undefined && !isValidIdempotencyKey(idempotencyKey)) {
      return res.status(400).json({ success: false, message: "Invalid idempotency key" });
    }

    const conversation = await Conversation.findById(req.params.id);
    if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found" });
    if (!isParticipant(conversation, req.user._id)) {
      return res.status(403).json({ success: false, message: "Not a participant" });
    }
    if (!(await hasSameUniversityParticipants(conversation))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }

    const idempotencyFilter = idempotencyKey
      ? {
          conversation: conversation._id,
          sender: req.user._id,
          idempotencyKey,
        }
      : null;
    let message = idempotencyFilter ? await ChatMessage.findOne(idempotencyFilter) : null;
    let isNewMessage = !message;

    if (!message) {
      try {
        message = await ChatMessage.create({
          conversation: conversation._id,
          sender:       req.user._id,
          text,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          readBy:       [req.user._id],
        });
      } catch (err) {
        if (err.code !== 11000 || !idempotencyFilter) throw err;
        message = await ChatMessage.findOne(idempotencyFilter);
        if (!message) throw err;
        isNewMessage = false;
      }
    }

    if (message.text !== text) {
      return res.status(409).json({
        success: false,
        message: "This idempotency key was already used for a different message",
      });
    }

    conversation.lastMessage   = message.text.slice(0, 500);
    conversation.lastMessageAt = message.createdAt ?? new Date();
    await conversation.save();

    const populated = await message.populate("sender", USER_POPULATE);
    const payload = {
      ...populated.toObject(),
      sender: await enrichAuthor(populated.sender),
      conversationId: conversation._id.toString(),
    };

    if (isNewMessage) {
      try {
        socketEmitter.emitChatMessage(conversation._id.toString(), payload, conversation.participants);
      } catch (err) {
        console.error("sendMessage socket notification error:", err);
      }
      try {
        await notifyNewChatMessage(conversation, message, payload.sender?.name);
      } catch (err) {
        console.error("sendMessage push notification error:", err);
      }
    }

    res.status(isNewMessage ? 201 : 200).json({ success: true, message: payload });
  } catch (err) {
    console.error("sendMessage error:", err);
    res.status(500).json({ success: false, message: "Failed to send message" });
  }
};
