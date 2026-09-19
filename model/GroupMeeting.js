import mongoose from "mongoose";

const GroupMeetingSchema = new mongoose.Schema(
    {
        groupId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Group",
            required: true,
            index: true,
        },
        title: {
            type: String,
            required: true,
            trim: true,
        },
        description: String,
        // Link to existing meeting if using a meeting service
        meetingId: String,
        meetingLink: String,
        scheduledBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        startTime: {
            type: Date,
            required: true,
        },
        endTime: Date,
        status: {
            type: String,
            enum: ["scheduled", "in_progress", "completed", "cancelled"],
            default: "scheduled",
        },
        attendees: [
            {
                userId: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: "User",
                },
                joinedAt: Date,
                leftAt: Date,
                duration: Number, // in seconds
            },
        ],
        recordingUrl: String,
        isRecorded: { type: Boolean, default: false },
    },
    {
        timestamps: true,
    }
);

GroupMeetingSchema.index({ groupId: 1, startTime: -1 });
GroupMeetingSchema.index({ scheduledBy: 1 });

export default mongoose.model("GroupMeeting", GroupMeetingSchema);
