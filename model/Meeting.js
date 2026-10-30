import mongoose from "mongoose";
import crypto from "crypto";

const ParticipantSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    role: { type: String, enum: ["host", "participant", "moderator"], default: "participant" },
    joinedAt: { type: Date, default: Date.now },
    isMuted: { type: Boolean, default: true },
    hasCameraOn: { type: Boolean, default: false },
    handRaised: { type: Boolean, default: false },
  },
  { _id: false }
);

const AttendanceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true },
    universityId: { type: String, default: null },
    role: { type: String, default: "participant" },
    totalDurationSeconds: { type: Number, default: 0 },
    joinedAt: { type: Date, default: Date.now },
    leftAt: { type: Date, default: null }
  },
  { _id: false }
);

const MeetingSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    hostId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    semesterTag: { type: String, trim: true, default: null },
    semesterGroupId: { type: mongoose.Schema.Types.ObjectId, ref: "Group", default: null },
    meetingCode: { type: String, unique: true, required: true, uppercase: true },
    isActive: { type: Boolean, default: false },
    isLocked: { type: Boolean, default: false },
    allowScreenShare: { type: Boolean, default: true },
    course: { type: String, trim: true, default: "General Class" },
    roomType: { type: String, trim: true, default: "Lecture" },
    scheduledAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    participants: { type: [ParticipantSchema], default: [] },
    attendanceLog: { type: [AttendanceSchema], default: [] },
    bannedUsers: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }], default: [] },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: "Conversation", default: null },
  },
  { timestamps: true }
);

MeetingSchema.index({ isActive: 1, createdAt: -1 });
MeetingSchema.index({ createdAt: -1 });
MeetingSchema.index({ hostId: 1 });
MeetingSchema.index({ semesterTag: 1 });

export const generateMeetingCode = () =>
  crypto.randomBytes(3).toString("hex").toUpperCase().slice(0, 6);

export default mongoose.model("Meeting", MeetingSchema);
