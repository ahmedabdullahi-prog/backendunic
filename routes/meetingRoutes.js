import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import {
  createMeeting,
  listMeetings,
  getActiveMeetings,
  getMeetingByCode,
  joinMeeting,
  startMeeting,
  endMeeting,
  updateMeetingSettings,
  getMeetingMessages,
  sendMeetingMessage,
  getMyMeetings,
} from "../controller/MeetingController.js";

const router = express.Router();
router.use(protect);

router.post("/", createMeeting);
router.get("/", listMeetings);
router.get("/active", getActiveMeetings);
router.get("/mine", getMyMeetings);
router.get("/code/:code", getMeetingByCode);
router.post("/code/:code/join", joinMeeting);
router.post("/:id/start", startMeeting);
router.post("/:id/end", endMeeting);
router.patch("/:id/settings", updateMeetingSettings);
router.get("/:id/messages", getMeetingMessages);
router.post("/:id/messages", sendMeetingMessage);

export default router;
