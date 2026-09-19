import mongoose from "mongoose";
 
const favoriteSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    bookId: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
  },
  { timestamps: true }
);
 
favoriteSchema.index({ userId: 1, bookId: 1 }, { unique: true });
 
export default mongoose.model("Favorite", favoriteSchema);