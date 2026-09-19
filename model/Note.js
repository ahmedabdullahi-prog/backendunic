// models/Note.js
import mongoose from "mongoose";

const noteSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    bookId: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
    page:   { type: Number, required: true },
    text:   { type: String, required: true },
  },
  { timestamps: true }
);

noteSchema.index({ userId: 1, bookId: 1 });
noteSchema.index({ userId: 1, bookId: 1, page: 1 }, { unique: true });

export default mongoose.model("Note", noteSchema);