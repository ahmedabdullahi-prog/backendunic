import mongoose from "mongoose";

const qrLogSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    book: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Book",
      default: null,
    },
    reservation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BookReservation",
      default: null,
    },
    action: {
      type: String,
      enum: ["checkin", "checkout"],
      required: true,
    },
    timestamp: { type: Date, default: Date.now },
    admin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

const QRLog = mongoose.model("QRLog", qrLogSchema);
export default QRLog;
