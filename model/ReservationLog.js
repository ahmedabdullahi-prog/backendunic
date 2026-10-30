import mongoose from "mongoose";

// Audit trail for reservation actions. Written best-effort from
// reservation.service.js — a logging failure never blocks or rolls
// back the underlying reservation action itself.
const reservationLogSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    reservation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Reservation",
      required: true,
    },
    seat: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Seat",
      default: null,
    },
    action: {
      type: String,
      enum: ["created", "checkin", "checkout", "qr_verify", "reschedule", "extend", "cancel", "no_show"],
      required: true,
    },
    // Only set if a staff/admin performed the action on the user's behalf
    // (e.g. an admin-initiated cancel) rather than the user themselves.
    admin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

reservationLogSchema.index({ reservation: 1, createdAt: -1 });
reservationLogSchema.index({ user: 1, createdAt: -1 });

const ReservationLog = mongoose.model("ReservationLog", reservationLogSchema);
export default ReservationLog;