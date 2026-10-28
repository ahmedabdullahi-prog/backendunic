import Conversation from "../model/Conversation.js";
import User from "../model/User.js";

const participantsShareUniversity = async (participants) => {
  const ids = [...new Set((participants ?? []).map((participant) => String(participant.user)))];
  if (!ids.length) return false;
  const users = await User.find({ _id: { $in: ids } }).select("universityId").lean();
  if (users.length !== ids.length) return false;
  const universities = new Set(users.map((user) => String(user.universityId ?? "").trim().toUpperCase()));
  return !universities.has("") && universities.size === 1;
};

export const registerChatSocketHandlers = (socket) => {
  let activeConversationId = null;
  let requestedConversationId = null;

  socket.on("chat:join", async (conversationId) => {
    const userId = socket.data?.userId;
    if (!userId || !conversationId) {
      socket.emit("chat:join-denied", { conversationId });
      return;
    }

    requestedConversationId = String(conversationId);
    try {
      const conversation = await Conversation.findOne({
        _id: conversationId,
        "participants.user": userId,
      }).select("_id participants").lean();

      if (!conversation || !(await participantsShareUniversity(conversation.participants))) {
        socket.emit("chat:join-denied", { conversationId });
        return;
      }

      if (requestedConversationId !== String(conversation._id)) return;
      if (activeConversationId && activeConversationId !== String(conversation._id)) {
        socket.leave(`chat:${activeConversationId}`);
      }
      activeConversationId = String(conversation._id);
      socket.join(`chat:${activeConversationId}`);
    } catch {
      socket.emit("chat:join-denied", { conversationId });
    }
  });

  socket.on("chat:leave", (conversationId) => {
    const requestedId = String(conversationId ?? "");
    if (requestedConversationId === requestedId) requestedConversationId = null;
    if (activeConversationId !== requestedId) return;
    socket.leave(`chat:${activeConversationId}`);
    activeConversationId = null;
  });

  socket.on("chat:typing", (typing) => {
    const userId = socket.data?.userId;
    if (!userId || !activeConversationId) return;
    socket.to(`chat:${activeConversationId}`).emit("chat:typing", {
      conversationId: activeConversationId,
      userId: String(userId),
      isTyping: Boolean(typing),
    });
  });
};
