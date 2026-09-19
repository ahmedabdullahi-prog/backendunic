import mongoose from "mongoose";

const GroupPostSchema = new mongoose.Schema(
    {
        groupId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Group",
            required: true,
            index: true,
        },
        authorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        title: {
            type: String,
            trim: true,
        },
        content: {
            type: String,
            required: true,
            trim: true,
        },
        attachments: [
            {
                type: { enum: ["image", "video", "pdf", "file"] },
                url: String,
                name: String,
                size: Number,
            },
        ],
        likes: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: "User",
            },
        ],
        comments: [
            {
                _id: mongoose.Schema.Types.ObjectId,
                author: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: "User",
                },
                text: String,
                createdAt: { type: Date, default: Date.now },
                likes: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
            },
        ],
        isPinned: { type: Boolean, default: false },
        isLocked: { type: Boolean, default: false },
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

GroupPostSchema.index({ groupId: 1, createdAt: -1 });
GroupPostSchema.index({ authorId: 1 });

export default mongoose.model("GroupPost", GroupPostSchema);
