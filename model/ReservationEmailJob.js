import mongoose from "mongoose";

const reservationEmailJobSchema = new mongoose.Schema(
  {
    reservation: { type: mongoose.Schema.Types.ObjectId, ref: "Reservation", required: true },
    key: { type: String, required: true, unique: true },
    kind: {
      type: String,
      enum: ["confirmed", "arrival", "late_warning", "no_show", "ending", "ended"],
      required: true,
    },
    recipient: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    status: { type: String, enum: ["pending", "processing", "sent", "failed"], default: "pending", index: true },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    lockedAt: Date,
    sentAt: Date,
    lastError: String,
  },
  { timestamps: true }
);

reservationEmailJobSchema.index({ status: 1, nextAttemptAt: 1 });

export default mongoose.model("ReservationEmailJob", reservationEmailJobSchema);
