import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import {
  listConversations,
  getOrCreatePrivate,
  createGroup,
  getMessages,
  sendMessage,
} from "../controller/ChatController.js";

const chatRoutes = express.Router();
chatRoutes.use(protect);

chatRoutes.get("/", listConversations);
chatRoutes.post("/group", createGroup);
chatRoutes.get("/private/:userId", getOrCreatePrivate);
chatRoutes.get("/:id/messages", getMessages);
chatRoutes.post("/:id/messages", sendMessage);

export default chatRoutes;
