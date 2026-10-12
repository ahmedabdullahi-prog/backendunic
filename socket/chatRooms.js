import Conversation from "../model/Conversation.js";

export const registerChatSocketHandlers = (socket) => {
  let activeConversationId = null;

  socket.on("chat:join", async (conversationId) => {
    const userId = socket.data?.userId;
    if (!userId || !conversationId) {
      socket.emit("chat:join-denied", { conversationId });
      return;
    }

    try {
      const conversation = await Conversation.findOne({
        _id: conversationId,
        "participants.user": userId,
      }).select("_id").lean();

      if (!conversation) {
        socket.emit("chat:join-denied", { conversationId });
        return;
      }

      if (activeConversationId && activeConversationId !== String(conversation._id)) {
        socket.leave(`chat:${activeConversationId}`);
      }
      activeConversationId = String(conversation._id);
      socket.join(`chat:${activeConversationId}`);
    } catch {
      socket.emit("chat:join-denied", { conversationId });
    }
  });
};
