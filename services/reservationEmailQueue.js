import ReservationEmailJob from "../model/ReservationEmailJob.js";
import Reservation from "../model/Reservation.js";
import { NO_SHOW_MINUTES, LATE_WARNING_MINUTES } from "../utils/reservationPolicy.js";
import {
  sendReservationCreatedEmail,
  sendReservation10minEmail,
  sendReservationArrivalEmail,
  sendReservationStartWarningEmail,
  sendReservationAutoCancelledEmail,
  sendReservationCompletedEmail,
} from "./emailService.js";

const MAX_ATTEMPTS = Math.max(1, Number(process.env.RESERVATION_EMAIL_MAX_ATTEMPTS) || 5);
const LOCK_TIMEOUT_MS = 10 * 60_000;

export const enqueueReservationEmail = async ({ reservation, kind, recipient, payload, session }) => {
  if (!recipient) return null;
  const eventTime = payload.time ? new Date(payload.time).toISOString() : "";
  const key = `${reservation._id}:${kind}${eventTime ? `:${eventTime}` : ""}`;
  return ReservationEmailJob.findOneAndUpdate(
    { key },
    {
      $setOnInsert: {
        reservation: reservation._id,
        key,
        kind,
        recipient,
        payload,
        status: "pending",
        nextAttemptAt: new Date(),
      },
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, session }
  );
};

const deliver = (job) => {
  const p = job.payload;
  switch (job.kind) {
    case "confirmed":
      return sendReservationCreatedEmail(job.recipient, p.name, p.seatNumber, p.date, p.start, p.end);
    case "arrival":
      return sendReservationArrivalEmail(job.recipient, p.name, p.seatNumber, p.time, p.minutesLeft || 5);
    case "late_warning":
      return sendReservationStartWarningEmail(
        job.recipient,
        p.name,
        p.seatNumber,
        p.time,
        p.minutesRemaining || Math.max(1, NO_SHOW_MINUTES - LATE_WARNING_MINUTES)
      );
    case "no_show":
      return sendReservationAutoCancelledEmail(job.recipient, p.name, p.seatNumber, p.time);
    case "ending":
      return sendReservation10minEmail(job.recipient, p.name, p.seatNumber, p.time, 10);
    case "ended":
      return sendReservationCompletedEmail(job.recipient, p.name, p.seatNumber, p.time);
    default:
      throw new Error(`Unsupported reservation email job: ${job.kind}`);
  }
};

export const processReservationEmailJobs = async (now = new Date(), batchSize = 20) => {
  for (let i = 0; i < batchSize; i += 1) {
    const staleLock = new Date(now.getTime() - LOCK_TIMEOUT_MS);
    const job = await ReservationEmailJob.findOneAndUpdate(
      {
        attempts: { $lt: MAX_ATTEMPTS },
        $or: [
          { status: { $in: ["pending", "failed"] }, nextAttemptAt: { $lte: now } },
          { status: "processing", lockedAt: { $lte: staleLock } },
        ],
      },
      {
        $set: { status: "processing", lockedAt: now },
        $inc: { attempts: 1 },
      },
      { sort: { nextAttemptAt: 1, createdAt: 1 }, returnDocument: "after" }
    );
    if (!job) break;

    try {
      if (["arrival", "late_warning", "ending", "no_show", "ended"].includes(job.kind)) {
        const reservation = await Reservation.findById(job.reservation).select("status startTime endTime");
        const expectedStatus = job.kind === "arrival" || job.kind === "late_warning"
          ? "pending"
          : job.kind === "ending"
            ? "active"
            : job.kind === "no_show"
              ? "no_show"
              : "completed";
        const expectedTime = job.kind === "arrival" || job.kind === "late_warning"
          ? reservation?.startTime
          : reservation?.endTime;
        if (
          !reservation ||
          reservation.status !== expectedStatus ||
          (expectedTime && new Date(expectedTime).getTime() !== new Date(p.time).getTime())
        ) {
          job.status = "sent";
          job.lastError = "Skipped because the reservation lifecycle changed before delivery.";
          job.lockedAt = undefined;
          await job.save();
          continue;
        }
      }
      const result = await deliver(job);
      if (result?.skipped) throw new Error(`Email delivery skipped: ${result.reason}`);
      job.status = "sent";
      job.sentAt = now;
      job.lockedAt = undefined;
      job.lastError = undefined;
      await job.save();
    } catch (error) {
      const exhausted = job.attempts >= MAX_ATTEMPTS;
      job.status = exhausted ? "failed" : "pending";
      job.lockedAt = undefined;
      job.lastError = String(error?.message || error).slice(0, 1000);
      if (!exhausted) {
        job.nextAttemptAt = new Date(now.getTime() + Math.min(60, 2 ** job.attempts) * 60_000);
      }
      await job.save();
      console.error(`[ReservationEmail] ${job.key} delivery attempt ${job.attempts} failed: ${job.lastError}`);
    }
  }
};
