import Meeting, { generateMeetingCode } from "../model/Meeting.js";
import MeetingChatMessage from "../model/MeetingChatMessage.js";
import Group from "../model/Group.js";
import User from "../model/User.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { enrichAuthor } from "../services/communityHelpers.js";

const USER_POPULATE = "name photo role department universityId studentId semester";

const idOf = (v) => (v && typeof v === "object" && v._id ? v._id : v);

const isMember = (meeting, userId) => {
  const uid = String(idOf(userId));
  return (meeting.participants ?? []).some((p) => String(idOf(p.user)) === uid);
};

const isHost = (meeting, userId) => {
  const uid = String(idOf(userId));
  if (String(idOf(meeting.hostId)) === uid) return true;
  return (meeting.participants ?? []).some(
    (p) => String(idOf(p.user)) === uid && p.role === "host"
  );
};

const isBanned = (meeting, userId) => {
  const uid = String(idOf(userId));
  return (meeting.bannedUsers ?? []).some((id) => String(idOf(id)) === uid);
};

const formatMeeting = async (meeting, currentUserId) => {
  const populated = await Meeting.findById(meeting._id)
    .populate("hostId", USER_POPULATE)
    .populate("participants.user", USER_POPULATE)
    .lean();

  const host = populated.hostId ? await enrichAuthor(populated.hostId) : null;
  const participants = await Promise.all(
    (populated.participants ?? []).map(async (p) => ({
      ...p,
      user: await enrichAuthor(p.user),
    }))
  );

  return {
    ...populated,
    hostId: host,
    host,
    participants,
    participantCount: participants.length,
    isHost: isHost(populated, currentUserId),
    isMember: isMember(populated, currentUserId),
  };
};

const canJoinSemesterMeeting = async (meeting, userId) => {
  if (!meeting.semesterGroupId) return true;
  const group = await Group.findById(meeting.semesterGroupId);
  if (!group) return true;
  if (group.visibility === "public") return true;
  return group.members.some((m) => m.user.toString() === userId.toString());
};

export const createMeeting = async (req, res) => {
  try {
    const { title, semesterTag, semesterGroupId, scheduledAt, course, roomType } = req.body;
    if (!title?.trim()) {
      return res.status(400).json({ success: false, message: "Meeting title is required" });
    }

    let code;
    let attempts = 0;
    do {
      code = generateMeetingCode();
      attempts++;
    } while (attempts < 10 && (await Meeting.findOne({ meetingCode: code })));

    const meeting = await Meeting.create({
      title: title.trim(),
      hostId: req.user._id,
      semesterTag: semesterTag?.trim() || null,
      semesterGroupId: semesterGroupId || null,
      meetingCode: code,
      course: course || "General Class",
      roomType: roomType || "Lecture",
      scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
      isActive: !scheduledAt,
      participants: [{ user: req.user._id, role: "host", isMuted: true, hasCameraOn: false }],
    });

    const formatted = await formatMeeting(meeting, req.user._id);
    socketEmitter.emitMeetingUpdated(formatted);
    res.status(201).json({ success: true, meeting: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to create meeting", error: err.message });
  }
};

export const listMeetings = async (req, res) => {
  try {
    const { active, mine, semester } = req.query;
    const filter = {};

    if (active === "true") filter.isActive = true;
    if (mine === "true") filter.hostId = req.user._id;
    if (semester) filter.semesterTag = semester;

    const meetings = await Meeting.find(filter)
      .sort({ isActive: -1, createdAt: -1 })
      .limit(50)
      .lean();

    const formatted = await Promise.all(
      meetings.map((m) => formatMeeting(m, req.user._id))
    );

    res.json({ success: true, meetings: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load meetings", error: err.message });
  }
};

export const getActiveMeetings = async (req, res) => {
  try {
    const meetings = await Meeting.find({ isActive: true })
      .sort({ updatedAt: -1 })
      .limit(30)
      .lean();

    const formatted = await Promise.all(
      meetings.map((m) => formatMeeting(m, req.user._id))
    );

    res.json({ success: true, meetings: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load active meetings", error: err.message });
  }
};

export const getMeetingByCode = async (req, res) => {
  try {
    const code = req.params.code.toUpperCase();
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return res.status(404).json({ success: false, message: "Meeting not found" });
    }

    if (isBanned(meeting, req.user._id) && !isHost(meeting, req.user._id)) {
      return res.status(403).json({ success: false, message: "You have been removed from this meeting" });
    }

    const formatted = await formatMeeting(meeting, req.user._id);
    res.json({ success: true, meeting: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load meeting", error: err.message });
  }
};

export const joinMeeting = async (req, res) => {
  try {
    const code = req.params.code.toUpperCase();
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      return res.status(404).json({ success: false, message: "Meeting not found" });
    }
    if (meeting.endedAt) {
      return res.status(410).json({ success: false, message: "Meeting has ended" });
    }
    if (isBanned(meeting, req.user._id) && !isHost(meeting, req.user._id)) {
      return res.status(403).json({ success: false, message: "You have been removed from this meeting" });
    }
    if (meeting.isLocked && !isHost(meeting, req.user._id)) {
      return res.status(403).json({ success: false, message: "Meeting is locked" });
    }

    const allowed = await canJoinSemesterMeeting(meeting, req.user._id);
    if (!allowed) {
      return res.status(403).json({ success: false, message: "You are not a member of this semester group" });
    }

    if (!isMember(meeting, req.user._id)) {
      meeting.participants.push({
        user: req.user._id,
        role: "participant",
        isMuted: true,
        hasCameraOn: false,
      });
      await meeting.save();
    }

    const formatted = await formatMeeting(meeting, req.user._id);
    socketEmitter.emitMeetingUpdated(formatted);
    res.json({ success: true, meeting: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to join meeting", error: err.message });
  }
};

export const startMeeting = async (req, res) => {
  try {
    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) return res.status(404).json({ success: false, message: "Meeting not found" });
    if (!isHost(meeting, req.user._id)) {
      return res.status(403).json({ success: false, message: "Only the host can start the meeting" });
    }

    meeting.isActive = true;
    meeting.endedAt = null;
    await meeting.save();

    const formatted = await formatMeeting(meeting, req.user._id);
    socketEmitter.emitMeetingUpdated(formatted);
    res.json({ success: true, meeting: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to start meeting", error: err.message });
  }
};

export const endMeeting = async (req, res) => {
  try {
    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) return res.status(404).json({ success: false, message: "Meeting not found" });
    if (!isHost(meeting, req.user._id)) {
      return res.status(403).json({ success: false, message: "Only the host can end the meeting" });
    }

    meeting.isActive = false;
    meeting.endedAt = new Date();
    await meeting.save();

    const formatted = await formatMeeting(meeting, req.user._id);
    socketEmitter.emitMeetingEnded(meeting.meetingCode);
    socketEmitter.emitMeetingUpdated(formatted);
    res.json({ success: true, meeting: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to end meeting", error: err.message });
  }
};

export const updateMeetingSettings = async (req, res) => {
  try {
    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) return res.status(404).json({ success: false, message: "Meeting not found" });
    if (!isHost(meeting, req.user._id)) {
      return res.status(403).json({ success: false, message: "Only the host can change settings" });
    }

    const { isLocked, allowScreenShare } = req.body;
    if (typeof isLocked === "boolean") meeting.isLocked = isLocked;
    if (typeof allowScreenShare === "boolean") meeting.allowScreenShare = allowScreenShare;
    await meeting.save();

    const formatted = await formatMeeting(meeting, req.user._id);
    socketEmitter.emitMeetingUpdated(formatted);
    res.json({ success: true, meeting: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update meeting", error: err.message });
  }
};

export const getMeetingMessages = async (req, res) => {
  try {
    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) return res.status(404).json({ success: false, message: "Meeting not found" });
    if (!isMember(meeting, req.user._id)) {
      return res.status(403).json({ success: false, message: "Not a participant" });
    }

    const messages = await MeetingChatMessage.find({ meeting: meeting._id })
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

export const sendMeetingMessage = async (req, res) => {
  try {
    const { message, type } = req.body;
    if (!message?.trim()) {
      return res.status(400).json({ success: false, message: "Message cannot be empty" });
    }

    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) return res.status(404).json({ success: false, message: "Meeting not found" });
    if (!isMember(meeting, req.user._id)) {
      return res.status(403).json({ success: false, message: "Not a participant" });
    }

    const chatMsg = await MeetingChatMessage.create({
      meeting: meeting._id,
      sender: req.user._id,
      message: message.trim(),
      type: type || "text",
    });

    const populated = await chatMsg.populate("sender", USER_POPULATE);
    const payload = {
      ...populated.toObject(),
      sender: await enrichAuthor(populated.sender),
      meetingId: meeting._id.toString(),
      meetingCode: meeting.meetingCode,
    };

    socketEmitter.emitMeetingChatMessage(meeting.meetingCode, payload);
    res.status(201).json({ success: true, message: payload });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to send message", error: err.message });
  }
};

export const getMyMeetings = async (req, res) => {
  try {
    const meetings = await Meeting.find({
      $or: [
        { hostId: req.user._id },
        { "participants.user": req.user._id },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    const formatted = await Promise.all(
      meetings.map((m) => formatMeeting(m, req.user._id))
    );

    res.json({ success: true, meetings: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load your meetings", error: err.message });
  }
};
