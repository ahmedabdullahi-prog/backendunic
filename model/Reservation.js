import mongoose, { Schema } from "mongoose";

const ReservationSchema = new Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    seat: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Seat",
      required: true,
      index: true,
    },

    startTime: {
      type: Date,
      required: true,
    },

    endTime: {
      type: Date,
      required: true,
    },

    status: {
      type: String,
      enum: ["pending", "active", "completed", "cancelled", "no_show"],
      default: "pending",
      index: true,
    },

    // Random token issued by the server on create/reschedule, scanned
    // at check-in. NOT derived from user id/username — a 192-bit
    // random value only the server ever generates, so it can't be
    // guessed or recreated client-side. This field was missing from
    // the schema before (only `checkInCode` existed and was unused),
    // which silently dropped every write to it.
    qrCode: {
      type: String,
      unique: true,
      sparse: true,
      required: false,
    },

    extensionCount: {
      type: Number,
      default: 0,
      min: 0,
      max: 1,
    },

    lastExtendedAt: Date,
    checkedInAt: Date,
    checkedOutAt: Date,
    cancelledAt: Date,
    cancellationReason: String,

    // Cron deduplication flags — prevent repeated emails/notifications
    startWarningSent: { type: Boolean, default: false },
    startReminderSent: { type: Boolean, default: false },
    endReminderSent: { type: Boolean, default: false },
    dayBeforeReminderSent: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Blocks two overlapping pending/active reservations on the same seat
// from both being persisted, even under concurrent requests. Note:
// this only catches exact (seat, startTime, endTime) duplicates, not
// every possible overlapping range — the real overlap protection is
// the application-level checkConflict() query in the service layer,
// run inside the create/reschedule transaction. This index is the
// last-resort backstop if that race is ever lost.
ReservationSchema.index(
  { seat: 1, startTime: 1, endTime: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["pending", "active"] },
    },
    name: "seat_time_conflict_guard",
  }
);

ReservationSchema.index({ seat: 1, startTime: 1 });
ReservationSchema.index({ createdAt: -1, status: 1 });

const Reservation = mongoose.model("Reservation", ReservationSchema);
export default Reservation;