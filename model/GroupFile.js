import mongoose from "mongoose";

const GroupFileSchema = new mongoose.Schema(
    {
        groupId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Group",
            required: true,
        },
        title: {
            type: String,
            required: true,
            trim: true,
        },
        description: String,
        url: {
            type: String,
            required: true,
        },
        fileType: {
            type: String,
            enum: ["lecture", "assignment", "lab", "slides", "resource", "other"],
            default: "resource",
        },
        mimeType: String,
        size: Number,
        uploadedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        downloads: { type: Number, default: 0 },
        visibility: {
            type: String,
            enum: ["public", "members_only"],
            default: "members_only",
        },
    },
    {
        timestamps: true,
    }
);

GroupFileSchema.index({ groupId: 1 });
GroupFileSchema.index({ uploadedBy: 1 });

export default mongoose.model("GroupFile", GroupFileSchema);
