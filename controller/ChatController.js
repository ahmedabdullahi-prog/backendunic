import https from "https";
import Conversation from "../model/Conversation.js";
import ChatMessage from "../model/ChatMessage.js";
import User from "../model/User.js";
import Group from "../model/Group.js";
import SemesterGroup from "../model/SemesterGroup.js";
import { hasSameUniversityUsers, resolveCanonicalUniversityIds } from "../services/chatUniversity.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { enrichAuthor } from "../services/communityHelpers.js";
import { notifyNewChatMessage } from "../services/notificationService.js";
import { getOnlineUsersList } from "../services/OnlineUser.js";
import {
  deleteCloudinaryResource,
  getSignedEbookUrl,
  uploadBufferToCloudinary,
} from "../utils/cloudinaryFiles.js";

const USER_POPULATE = "name fullName displayName username photo avatar role department universityId studentId isUniversityVerified universityVerified";
const isObjectId = (value) => typeof value === "string" && /^[a-f\d]{24}$/iu.test(value);
const isValidIdempotencyKey = (value) =>
  typeof value === "string" && value.length > 0 && value.length <= 128 && /^[\w.:-]+$/u.test(value);
const privateKeyFor = (first, second) =>
  [String(first).toLowerCase(), String(second).toLowerCase()].sort().join(":");
const isParticipant = (conversation, userId) =>
  conversation.participants.some((participant) => String(participant.user) === String(userId));
const isPrivateConversationBetween = (conversation, firstUserId, secondUserId) => {
  if (conversation?.type !== "private" || conversation.participants?.length !== 2) return false;
  const participantIds = new Set(conversation.participants.map((participant) =>
    String(participant.user).toLowerCase()
  ));
  return participantIds.has(String(firstUserId).toLowerCase())
    && participantIds.has(String(secondUserId).toLowerCase());
};

const hasSameUniversityParticipants = (conversation) =>
  hasSameUniversityUsers((conversation.participants ?? []).map((participant) => participant.user));

const hasSharedGroup = async (firstUserId, secondUserId) => {
  const members = { "members.user": { $all: [firstUserId, secondUserId] } };
  const [group, semesterGroup] = await Promise.all([
    Group.exists(members),
    SemesterGroup.exists(members),
  ]);
  return Boolean(group || semesterGroup);
};

const mayStartPrivateChat = async (recipient, senderId) =>
  (recipient.privacyPrefs?.allowMessagesFrom ?? "groups") === "groups"
  && hasSharedGroup(senderId, recipient._id);

const assertPrivateMessageAllowed = async (conversation, senderId) => {
  if (conversation.type !== "private") return true;
  const recipientId = conversation.participants.find(
    (participant) => String(participant.user) !== String(senderId)
  )?.user;
  const recipient = recipientId ? await User.findById(recipientId).select("privacyPrefs") : null;
  return Boolean(recipient && await mayStartPrivateChat(recipient, senderId));
};

const formatConversation = async (conversation, currentUserId) => {
  const populated = await Conversation.findById(conversation._id)
    .populate("participants.user", USER_POPULATE)
    .populate("createdBy", USER_POPULATE)
    .lean();
  if (!populated) return null;

  const onlineUsers = new Set(getOnlineUsersList().map(String));
  const participants = await Promise.all((populated.participants ?? [])
    .filter((participant) => participant?.user)
    .map(async (participant) => {
      const author = await enrichAuthor(participant.user);
      if (populated.type !== "private") return { ...participant, user: author };
      const privacy = await User.findById(author._id).select("privacyPrefs").lean();
      const isOnline = privacy?.privacyPrefs?.showOnlineStatus !== false
        && onlineUsers.has(String(author._id));
      return { ...participant, user: { ...author, isOnline } };
    }));

  let displayName = populated.name;
  let displayPhoto = null;
  let otherUser = null;
  if (populated.type === "private") {
    otherUser = participants.find(
      (participant) => String(participant.user?._id) !== String(currentUserId)
    )?.user;
    if (!otherUser) return null;
    displayName = otherUser.name ?? otherUser.displayName ?? otherUser.fullName ?? "Chat";
    displayPhoto = otherUser.photo ?? otherUser.avatar ?? null;
  }
  const currentParticipant = populated.participants?.find(
    (participant) => String(participant.user?._id ?? participant.user) === String(currentUserId)
  );
  return {
    ...populated,
    participants,
    displayName,
    displayPhoto,
    otherUser,
    unreadCount: currentParticipant?.unreadCount ?? 0,
  };
};

export const listConversations = async (req, res) => {
  try {
    const filter = { "participants.user": req.user._id };
    if (req.query.type === "private" || req.query.type === "group") filter.type = req.query.type;
    const conversations = await Conversation.find(filter)
      .sort({ lastMessageAt: -1, updatedAt: -1 })
      .lean();
    const formatted = await Promise.all(conversations.map(async (conversation) =>
      (await hasSameUniversityParticipants(conversation))
        ? formatConversation(conversation, req.user._id)
        : null
    ));
    res.json({ success: true, conversations: formatted.filter(Boolean) });
  } catch (err) {
    console.error("listConversations error:", err);
    res.status(500).json({ success: false, message: "Failed to load chats" });
  }
};

export const searchChatUsers = async (req, res) => {
  try {
    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim().replace(/^@/u, "") : "";
    const query = rawQuery.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    if (query.length < 2) {
      return res.status(400).json({ success: false, message: "Enter at least 2 characters to search" });
    }

    const users = await User.find({
      _id: { $ne: req.user._id },
      status: "active",
      deletedAt: { $exists: false },
      $or: [
        { name: { $regex: query, $options: "i" } },
        { fullName: { $regex: query, $options: "i" } },
        { displayName: { $regex: query, $options: "i" } },
        { username: { $regex: query, $options: "i" } },
        { department: { $regex: query, $options: "i" } },
      ],
    })
      .select("name fullName displayName username photo avatar role department privacyPrefs")
      .limit(100)
      .lean();

    const affiliations = await resolveCanonicalUniversityIds([
      req.user._id,
      ...users.map((candidate) => candidate._id),
    ]);
    const currentInstitutionId = affiliations.get(String(req.user._id));
    const isAdmin = req.user.role === "admin";
    if (!currentInstitutionId && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: "Verify your university affiliation before searching for people to message.",
      });
    }

    const sameUniversityUsers = users.filter((candidate) =>
      Boolean(affiliations.get(String(candidate._id)))
      && (isAdmin || affiliations.get(String(candidate._id)) === currentInstitutionId)
    );
    const privateKeys = sameUniversityUsers.map((candidate) =>
      privateKeyFor(req.user._id, candidate._id)
    );
    const existingConversations = privateKeys.length
      ? await Conversation.find({
        type: "private",
        "participants.user": req.user._id,
        $or: [
          { privateKey: { $in: privateKeys } },
          { privateKey: { $exists: false } },
          { privateKey: null },
        ],
      })
        .select("privateKey participants")
        .lean()
      : [];
    const existingPrivateKeys = new Set(existingConversations.flatMap((conversation) => {
      if (conversation.privateKey) return [conversation.privateKey];
      const participantIds = (conversation.participants ?? []).map((participant) =>
        String(participant.user)
      );
      if (participantIds.length !== 2 || !participantIds.includes(String(req.user._id))) return [];
      return [privateKeyFor(participantIds[0], participantIds[1])];
    }));
    const onlineUsers = new Set(getOnlineUsersList().map(String));
    const results = await Promise.all(sameUniversityUsers.slice(0, 20).map(async (candidate) => ({
      _id: candidate._id,
      name: candidate.name,
      fullName: candidate.fullName || candidate.name,
      displayName: candidate.displayName || candidate.name,
      username: candidate.username || null,
      photo: candidate.photo ?? candidate.avatar ?? null,
      role: candidate.role,
      department: candidate.department || null,
      isOnline: candidate.privacyPrefs?.showOnlineStatus !== false && onlineUsers.has(String(candidate._id)),
      hasConversation: existingPrivateKeys.has(privateKeyFor(req.user._id, candidate._id)),
      canMessage: existingPrivateKeys.has(privateKeyFor(req.user._id, candidate._id))
        || await mayStartPrivateChat(candidate, req.user._id),
    })));
    res.json({ success: true, users: results });
  } catch (err) {
    console.error("searchChatUsers error:", err);
    res.status(500).json({ success: false, message: "Could not search users" });
  }
};

export const getOrCreatePrivate = async (req, res) => {
  try {
    const recipientId = req.params.userId;
    if (!isObjectId(recipientId)) {
      return res.status(400).json({ success: false, message: "Invalid user ID" });
    }
    if (recipientId.toLowerCase() === String(req.user._id).toLowerCase()) {
      return res.status(400).json({ success: false, message: "Cannot chat with yourself" });
    }

    const recipient = await User.findById(recipientId)
      .select(`${USER_POPULATE} privacyPrefs status`);
    if (!recipient || recipient.status !== "active") {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    const key = privateKeyFor(req.user._id, recipientId);
    let conversation = await Conversation.findOne({ privateKey: key });
    const participants = [{ user: req.user._id }, { user: recipientId }];
    if (!(await hasSameUniversityParticipants({ participants }))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }
    if (!conversation) {
      conversation = await Conversation.findOne({
        type: "private",
        "participants.user": { $all: [req.user._id, recipientId] },
        $expr: { $eq: [{ $size: "$participants" }, 2] },
      });
      if (conversation) {
        conversation.privateKey = key;
        try {
          await conversation.save();
        } catch (err) {
          if (err.code !== 11000) throw err;
          conversation = await Conversation.findOne({ privateKey: key });
        }
      }
    }
    if (!conversation && !(await mayStartPrivateChat(recipient, req.user._id))) {
      return res.status(403).json({
        success: false,
        message: "You can only message people in your groups, and this user may have disabled new messages.",
      });
    }
    if (!conversation) {
      try {
        conversation = await Conversation.create({
          type: "private",
          privateKey: key,
          createdBy: req.user._id,
          participants,
          lastMessageAt: new Date(),
        });
      } catch (err) {
        if (err.code !== 11000) throw err;
        conversation = await Conversation.findOne({ privateKey: key });
      }
    }
    if (!isPrivateConversationBetween(conversation, req.user._id, recipientId)
      || !isParticipant(conversation, req.user._id)) {
      return res.status(403).json({ success: false, message: "Not a participant" });
    }
    if (!(await hasSameUniversityParticipants(conversation))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }
    res.json({ success: true, conversation: await formatConversation(conversation, req.user._id) });
  } catch (err) {
    console.error("getOrCreatePrivate error:", err);
    res.status(500).json({ success: false, message: "Failed to start chat" });
  }
};

export const createGroup = async (req, res) => {
  try {
    const { name, participantIds, semesterTag } = req.body;
    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ success: false, message: "Group name is required" });
    }
    if (participantIds !== undefined && !Array.isArray(participantIds)) {
      return res.status(400).json({ success: false, message: "Participant IDs must be an array" });
    }
    const ids = new Set([String(req.user._id), ...(participantIds ?? []).map(String)]);
    const participants = [...ids].map((user) => ({ user }));
    if (!(await hasSameUniversityParticipants({ participants }))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }
    const conversation = await Conversation.create({
      type: "group",
      name: name.trim(),
      semesterTag: typeof semesterTag === "string" ? semesterTag.trim() || null : null,
      createdBy: req.user._id,
      participants,
      lastMessageAt: new Date(),
    });
    res.status(201).json({ success: true, conversation: await formatConversation(conversation, req.user._id) });
  } catch (err) {
    console.error("createGroup error:", err);
    res.status(500).json({ success: false, message: "Failed to create group" });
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
    const enriched = await Promise.all(messages.map(async (message) => ({
      ...message,
      sender: await enrichAuthor(message.sender),
    })));
    res.json({ success: true, messages: enriched });
  } catch (err) {
    console.error("getMessages error:", err);
    res.status(500).json({ success: false, message: "Failed to load messages" });
  }
};

const getPrivateRecipient = async (conversation, senderId) => {
  if (conversation.type !== "private") return true;
  return assertPrivateMessageAllowed(conversation, senderId);
};

const hasValidAttachmentSignature = (file) => {
  const buffer = file.buffer;
  const matches = (offset, bytes) =>
    bytes.every((byte, index) => buffer[offset + index] === byte);
  switch (file.mimetype) {
    case "image/jpeg":
      return matches(0, [0xff, 0xd8, 0xff]);
    case "image/png":
      return matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/gif":
      return ["GIF87a", "GIF89a"].includes(buffer.subarray(0, 6).toString("ascii"));
    case "image/webp":
      return buffer.subarray(0, 4).toString("ascii") === "RIFF"
        && buffer.subarray(8, 12).toString("ascii") === "WEBP";
    case "video/mp4":
      return buffer.subarray(4, 8).toString("ascii") === "ftyp";
    case "video/webm":
      return matches(0, [0x1a, 0x45, 0xdf, 0xa3]);
    case "application/pdf":
      return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    case "application/msword":
    case "application/vnd.ms-excel":
    case "application/vnd.ms-powerpoint":
      return matches(0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      return matches(0, [0x50, 0x4b, 0x03, 0x04]);
    case "text/plain":
      return !buffer.includes(0) && !buffer.toString("utf8").includes("\ufffd");
    default:
      return false;
  }
};

export const sendMessage = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid conversation ID" });
    }
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) return res.status(400).json({ success: false, message: "Message cannot be empty" });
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
    if (!(await getPrivateRecipient(conversation, req.user._id))) {
      return res.status(403).json({ success: false, message: "This user is not accepting messages from you" });
    }
    if (!(await hasSameUniversityParticipants(conversation))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }

    const idempotencyFilter = idempotencyKey
      ? { conversation: conversation._id, sender: req.user._id, idempotencyKey }
      : null;
    let message = idempotencyFilter ? await ChatMessage.findOne(idempotencyFilter) : null;
    let isNewMessage = !message;
    if (!message) {
      try {
        message = await ChatMessage.create({
          conversation: conversation._id,
          sender: req.user._id,
          text,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          readBy: [req.user._id],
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
    conversation.lastMessage = text.slice(0, 500);
    conversation.lastMessageAt = message.createdAt ?? new Date();
    if (isNewMessage) {
      conversation.participants.forEach((participant) => {
        if (String(participant.user) !== String(req.user._id)) {
          participant.unreadCount = (participant.unreadCount ?? 0) + 1;
        }
      });
    }
    await conversation.save();
    const populated = await message.populate("sender", USER_POPULATE);
    const payload = {
      ...populated.toObject(),
      sender: await enrichAuthor(populated.sender),
      conversationId: String(conversation._id),
    };
    if (isNewMessage) {
      try {
        socketEmitter.emitChatMessage(String(conversation._id), payload, conversation.participants);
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

export const markConversationRead = async (req, res) => {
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
    const unreadMessages = await ChatMessage.find({
      conversation: conversation._id,
      sender: { $ne: req.user._id },
      readBy: { $ne: req.user._id },
    }).select("_id").lean();
    await ChatMessage.updateMany(
      { conversation: conversation._id, sender: { $ne: req.user._id }, readBy: { $ne: req.user._id } },
      { $addToSet: { readBy: req.user._id } }
    );
    const participant = conversation.participants.find(
      (entry) => String(entry.user) === String(req.user._id)
    );
    if (participant) participant.unreadCount = 0;
    await conversation.save();
    const messageIds = unreadMessages.map((message) => String(message._id));
    if (messageIds.length) socketEmitter.emitChatRead(conversation._id, req.user._id, messageIds);
    res.json({ success: true, messageIds });
  } catch (err) {
    console.error("markConversationRead error:", err);
    res.status(500).json({ success: false, message: "Could not update read receipts" });
  }
};

export const uploadChatAttachment = async (req, res) => {
  let uploaded;
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid conversation ID" });
    }
    const { file } = req;
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!file) return res.status(400).json({ success: false, message: "Choose an attachment" });
    if (!hasValidAttachmentSignature(file)) {
      return res.status(400).json({ success: false, message: "Attachment content does not match its file type" });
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
    if (!(await getPrivateRecipient(conversation, req.user._id))) {
      return res.status(403).json({ success: false, message: "This user is not accepting messages from you" });
    }
    if (!(await hasSameUniversityParticipants(conversation))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }
    if (idempotencyKey) {
      const existing = await ChatMessage.findOne({
        conversation: conversation._id,
        sender: req.user._id,
        idempotencyKey,
      });
      if (existing) {
        const populated = await existing.populate("sender", USER_POPULATE);
        return res.json({
          success: true,
          message: {
            ...populated.toObject(),
            sender: await enrichAuthor(populated.sender),
            conversationId: String(conversation._id),
          },
        });
      }
    }

    const resourceType = file.mimetype.startsWith("image/")
      ? "image"
      : file.mimetype.startsWith("video/")
        ? "video"
        : "raw";
    uploaded = await uploadBufferToCloudinary(file.buffer, {
      folder: "unicore/private-chat",
      resource_type: resourceType,
      type: "authenticated",
      overwrite: false,
    });
    const message = await ChatMessage.create({
      conversation: conversation._id,
      sender: req.user._id,
      text,
      attachments: [{
        name: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
        publicId: uploaded.public_id,
        resourceType,
        format: uploaded.format || file.originalname.split(".").pop().toLowerCase(),
      }],
      ...(idempotencyKey ? { idempotencyKey } : {}),
      readBy: [req.user._id],
    });
    conversation.lastMessage = text || `Attachment: ${file.originalname}`;
    conversation.lastMessageAt = message.createdAt ?? new Date();
    conversation.participants.forEach((participant) => {
      if (String(participant.user) !== String(req.user._id)) {
        participant.unreadCount = (participant.unreadCount ?? 0) + 1;
      }
    });
    await conversation.save();
    const populated = await message.populate("sender", USER_POPULATE);
    const payload = {
      ...populated.toObject(),
      sender: await enrichAuthor(populated.sender),
      conversationId: String(conversation._id),
    };
    socketEmitter.emitChatMessage(String(conversation._id), payload, conversation.participants);
    try {
      await notifyNewChatMessage(conversation, message, payload.sender?.name);
    } catch (err) {
      console.error("uploadChatAttachment notification error:", err);
    }
    res.status(201).json({ success: true, message: payload });
  } catch (err) {
    if (uploaded?.public_id) {
      await deleteCloudinaryResource(uploaded.public_id, uploaded.resource_type, "authenticated");
    }
    console.error("uploadChatAttachment error:", err);
    res.status(500).json({ success: false, message: "Could not send attachment" });
  }
};

export const readChatAttachment = async (req, res) => {
  try {
    if (!isObjectId(req.params.id) || !isObjectId(req.params.messageId)) {
      return res.status(404).json({ success: false, message: "Attachment not found" });
    }
    const conversation = await Conversation.findById(req.params.id).select("participants").lean();
    if (!conversation || !conversation.participants.some(
      (participant) => String(participant.user) === String(req.user._id)
    ) || !(await hasSameUniversityParticipants(conversation))) {
      return res.status(404).json({ success: false, message: "Attachment not found" });
    }
    const message = await ChatMessage.findOne({
      _id: req.params.messageId,
      conversation: conversation._id,
    }).lean();
    const index = Number(req.params.attachmentIndex);
    const attachment = Number.isInteger(index) ? message?.attachments?.[index] : null;
    if (!attachment || !["image", "video", "raw"].includes(attachment.resourceType)) {
      return res.status(404).json({ success: false, message: "Attachment not found" });
    }
    const signedUrl = getSignedEbookUrl(attachment.publicId, {
      format: attachment.format,
      resourceType: attachment.resourceType,
      expiresInSeconds: 120,
    });
    const requestOptions = req.headers.range ? { headers: { range: req.headers.range } } : {};
    const upstreamRequest = https.get(signedUrl, requestOptions, (upstream) => {
      if (upstream.statusCode !== 200 && upstream.statusCode !== 206) {
        upstream.resume();
        return res.status(502).json({ success: false, message: "Could not retrieve attachment" });
      }
      const disposition = attachment.resourceType === "raw" && attachment.mimeType !== "application/pdf"
        ? "attachment"
        : "inline";
      res.setHeader("Content-Type", attachment.mimeType);
      res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(attachment.name)}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, no-store");
      if (upstream.headers["content-range"]) res.setHeader("Content-Range", upstream.headers["content-range"]);
      if (upstream.headers["accept-ranges"]) res.setHeader("Accept-Ranges", upstream.headers["accept-ranges"]);
      if (upstream.headers["content-length"]) {
        res.setHeader("Content-Length", upstream.headers["content-length"]);
      }
      if (upstream.statusCode === 206) res.status(206);
      upstream.pipe(res);
    });
    upstreamRequest.setTimeout(20_000, () => {
      upstreamRequest.destroy(new Error("Chat attachment request timed out"));
    });
    upstreamRequest.on("error", (err) => {
      console.error("readChatAttachment error:", err);
      if (!res.headersSent) res.status(502).json({ success: false, message: "Could not retrieve attachment" });
      else res.destroy(err);
    });
  } catch (err) {
    console.error("readChatAttachment error:", err);
    res.status(500).json({ success: false, message: "Could not retrieve attachment" });
  }
};

export const deleteOwnMessage = async (req, res) => {
  try {
    if (!isObjectId(req.params.id) || !isObjectId(req.params.messageId)) {
      return res.status(400).json({ success: false, message: "Invalid message ID" });
    }
    const conversation = await Conversation.findById(req.params.id);
    if (!conversation || !isParticipant(conversation, req.user._id)) {
      return res.status(404).json({ success: false, message: "Message not found" });
    }
    if (!(await hasSameUniversityParticipants(conversation))) {
      return res.status(403).json({ success: false, message: "Chats are limited to your university" });
    }
    const message = await ChatMessage.findOne({
      _id: req.params.messageId,
      conversation: conversation._id,
    });
    if (!message) return res.status(404).json({ success: false, message: "Message not found" });
    if (String(message.sender) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: "You can only delete your own messages" });
    }
    await ChatMessage.deleteOne({ _id: message._id, conversation: conversation._id });
    await Promise.all((message.attachments ?? []).map((attachment) =>
      deleteCloudinaryResource(attachment.publicId, attachment.resourceType, "authenticated")
    ));
    conversation.participants.forEach((participant) => {
      const wasRead = (message.readBy ?? []).some((id) => String(id) === String(participant.user));
      if (String(participant.user) !== String(req.user._id) && !wasRead) {
        participant.unreadCount = Math.max(0, (participant.unreadCount ?? 0) - 1);
      }
    });
    const latest = await ChatMessage.findOne({ conversation: conversation._id })
      .sort({ createdAt: -1 })
      .lean();
    conversation.lastMessage = latest?.text || (latest?.attachments?.[0]?.name
      ? `Attachment: ${latest.attachments[0].name}`
      : "");
    conversation.lastMessageAt = latest?.createdAt || null;
    await conversation.save();
    socketEmitter.emitChatMessageDeleted(conversation._id, message._id);
    res.json({ success: true, messageId: String(message._id) });
  } catch (err) {
    console.error("deleteOwnMessage error:", err);
    res.status(500).json({ success: false, message: "Could not delete message" });
  }
};
