import express from "express";
import multer from "multer";
import { protect } from "../middleware/AuthMiddleware.js";
import {
  listConversations,
  searchChatUsers,
  getOrCreatePrivate,
  createGroup,
  getMessages,
  sendMessage,
  markConversationRead,
  uploadChatAttachment,
  readChatAttachment,
  deleteOwnMessage,
} from "../controller/ChatController.js";

const chatRoutes = express.Router();
chatRoutes.use(protect);

const allowedAttachments = new Map([
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/png", [".png"]],
  ["image/gif", [".gif"]],
  ["image/webp", [".webp"]],
  ["video/mp4", [".mp4"]],
  ["video/webm", [".webm"]],
  ["application/pdf", [".pdf"]],
  ["application/msword", [".doc"]],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", [".docx"]],
  ["application/vnd.ms-excel", [".xls"]],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", [".xlsx"]],
  ["application/vnd.ms-powerpoint", [".ppt"]],
  ["application/vnd.openxmlformats-officedocument.presentationml.presentation", [".pptx"]],
  ["text/plain", [".txt"]],
]);

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extension = file.originalname.slice(file.originalname.lastIndexOf(".")).toLowerCase();
    if (!allowedAttachments.get(file.mimetype)?.includes(extension)) {
      return callback(new Error("Unsupported attachment type"));
    }
    callback(null, true);
  },
});

const uploadSingleAttachment = (req, res, next) => {
  attachmentUpload.single("file")(req, res, (err) => {
    if (!err) return next();
    const isLimit = err.code === "LIMIT_FILE_SIZE";
    return res.status(isLimit ? 413 : 400).json({
      success: false,
      message: isLimit ? "Attachments must be 25 MB or smaller" : err.message || "Invalid attachment",
    });
  });
};

chatRoutes.get("/users/search", searchChatUsers);
chatRoutes.get("/", listConversations);
chatRoutes.post("/group", createGroup);
chatRoutes.get("/private/:userId", getOrCreatePrivate);
chatRoutes.post("/:id/attachments", uploadSingleAttachment, uploadChatAttachment);
chatRoutes.get("/:id/messages", getMessages);
chatRoutes.post("/:id/read", markConversationRead);
chatRoutes.post("/:id/messages", sendMessage);
chatRoutes.delete("/:id/messages/:messageId", deleteOwnMessage);
chatRoutes.get("/:id/messages/:messageId/attachments/:attachmentIndex", readChatAttachment);

export default chatRoutes;
