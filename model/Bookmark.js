// models/Bookmark.js
import mongoose from "mongoose";

const bookmarkSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    bookId: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
    page:   { type: Number, required: true },
    note:   { type: String, default: "" },
  },
  { timestamps: true }
);

bookmarkSchema.index({ userId: 1, bookId: 1, page: 1 });

export default mongoose.model("Bookmark", bookmarkSchema);