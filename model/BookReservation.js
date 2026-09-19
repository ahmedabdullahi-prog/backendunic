import mongoose from "mongoose";
import crypto from "crypto";

const bookReservationSchema = new mongoose.Schema(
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
    status: {
      type: String,
      enum: ["pending", "active", "approved", "borrowed", "returned", "cancelled", "rejected", "expired"],
      default: "pending",
    },
    reservedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, default: null },
    returnedAt: { type: Date, default: null },
    borrowedAt: { type: Date, default: null },
    qrCode: {
      type: String,
      unique: true,
      sparse: true,
      default: null,
    },
    qrScannedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: null },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    rejectedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    approvedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    dueDate: { type: Date, default: null },
  },
  { timestamps: true }
);

bookReservationSchema.pre("save", function () {
  if (["approved", "active", "borrowed"].includes(this.status) && !this.qrCode) {
    this.qrCode = `QR-${crypto.randomUUID()}`;
  }
});

const BookReservation = mongoose.model("BookReservation", bookReservationSchema);
export default BookReservation;
