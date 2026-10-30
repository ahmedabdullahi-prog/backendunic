import mongoose from "mongoose";

const bookViewSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    book: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Book",
      required: true,
    },
    viewedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

// One row per user+book — repeat views just bump viewedAt (see controller upsert)
bookViewSchema.index({ user: 1, book: 1 }, { unique: true });
bookViewSchema.index({ user: 1, viewedAt: -1 });
bookViewSchema.index({ viewedAt: -1 });

export default mongoose.model("BookView", bookViewSchema);