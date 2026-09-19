import mongoose from "mongoose";

const { Schema } = mongoose;

const PostReportSchema = new Schema(
  {
    post: {
      type: Schema.Types.ObjectId,
      ref: "Post",
      required: true,
      index: true,
    },
    reportedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    category: {
      type: String,
      enum: ["spam", "harassment", "fake", "violence", "other"],
      default: "other",
    },
    status: {
      type: String,
      enum: ["pending", "reviewed", "dismissed"],
      default: "pending",
    },
  },
  { timestamps: true }
);

PostReportSchema.index({ post: 1, reportedBy: 1 }, { unique: true });

const PostReport = mongoose.model("PostReport", PostReportSchema);

export default PostReport;
