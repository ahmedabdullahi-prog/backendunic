// models/ReadingProgress.js
import mongoose from "mongoose";

const readingProgressSchema = new mongoose.Schema(
  {
    userId:   { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    bookId:   { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
    lastPage: { type: Number, default: 1 },
    percent:  { type: Number, default: 0, min: 0, max: 100 },
    timeSpent: { type: Number, default: 0 }, // seconds
    completed: { type: Boolean, default: false },
    lastReadAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

readingProgressSchema.index({ userId: 1, bookId: 1 }, { unique: true });
readingProgressSchema.index({ userId: 1, lastReadAt: -1 });
readingProgressSchema.index({ lastReadAt: -1 });

export default mongoose.model("ReadingProgress", readingProgressSchema);