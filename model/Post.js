import mongoose from "mongoose";

const { Schema } = mongoose;

const CommentSchema = new Schema(
  {
    author: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    parentComment: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    status: {
      type: String,
      enum: ["active", "hidden", "deleted"],
      default: "active",
    },
    editedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// One attachment = one uploaded file (image, video, or pdf).
// A post can have any number of these now, instead of a single `image`.
const AttachmentSchema = new Schema(
  {
    type: {
      type: String,
      enum: ["image", "video", "pdf"],
      required: true,
    },
    url: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      default: null,
    },
    size: {
      type: Number,
      default: null,
    },
  },
  { _id: false }
);

const PostSchema = new Schema(
  {
    author: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },
    content: {
      type: String,
      required: [true, "Post content is required"],
      trim: true,
      maxlength: 5000,
    },
    // Legacy single-image field — kept so old posts still render.
    image: {
      type: String,
      default: null,
    },
    // New: multiple images/videos/pdfs per post.
    attachments: {
      type: [AttachmentSchema],
      default: [],
    },
    tags: {
      type: [String],
      default: [],
    },
    semesterTag: {
      type: String,
      trim: true,
      default: null,
    },
    likes: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    comments: [CommentSchema],
    status: {
      type: String,
      enum: ["active", "hidden", "reported", "deleted"],
      default: "active",
    },
    editedAt: {
      type: Date,
      default: null,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

PostSchema.index({ createdAt: -1 });
PostSchema.index({ tags: 1 });
PostSchema.index({ status: 1 });
PostSchema.index({ author: 1, createdAt: -1 });

PostSchema.set("toJSON", { virtuals: true });
PostSchema.set("toObject", { virtuals: true });

PostSchema.virtual("likesCount").get(function () {
  return this.likes ? this.likes.length : 0;
});

PostSchema.virtual("commentsCount").get(function () {
  return this.comments ? this.comments.length : 0;
});

const Post = mongoose.models.Post || mongoose.model("Post", PostSchema);

export default Post;