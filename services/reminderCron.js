import cron from "node-cron";
import mongoose from "mongoose";
import { DateTime } from "luxon";
import Reservation from "../model/Reservation.js";
import Seat from "../model/Seat.js";
import Borrow from "../model/Borrow.js";
import {
  sendBookReturnReminderEmail,
  sendBookDueReachedEmail,
} from "./emailService.js";
import { enqueueReservationEmail, processReservationEmailJobs } from "./reservationEmailQueue.js";
import {
  notifyReservationReminder,
  notifyReservationStartWarning,
  notifyNoShow,
  notifyBookDueSoon,
  notifyBookOverdue,
} from "./notificationService.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { OFFICIAL_TIME_ZONE, officialDateRange } from "../utils/officialtime.js";
import {
  ARRIVAL_REMINDER_MINUTES,
  END_REMINDER_MINUTES,
  LATE_WARNING_MINUTES,
  NO_SHOW_MINUTES,
} from "../utils/reservationPolicy.js";

let cronStarted = false;
let reservationCronTask = null;

const releaseSeat = async (seatId) => {
  if (!seatId) return;
  const seat = await Seat.findByIdAndUpdate(
    seatId,
    { status: "available", isReserved: false, currentReservation: null },
    { returnDocument: "after" }
  );
  if (seat) socketEmitter.emitSeatUpdated(seat);
};

const resolveUserId = (reservation) => {
  const u = reservation.user;
  if (!u) return null;
  if (typeof u === "object" && u._id) return u._id.toString();
  return u.toString();
};

const transitionReservationWithEmail = async ({ reservation, filter, update, kind, payload }) => {
  const session = await mongoose.startSession();
  let updated = null;
  try {
    await session.withTransaction(async () => {
      updated = await Reservation.findOneAndUpdate(filter, update, {
        returnDocument: "after",
        session,
      });
      if (updated && reservation.user?.email) {
        await enqueueReservationEmail({
          reservation: updated,
          kind,
          recipient: reservation.user.email,
          payload,
          session,
        });
      }
    });
  } finally {
    await session.endSession();
  }
  return updated;
};

const fmtDue = (d) =>
  new Date(d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

/** Borrow book reminders: day-before + due-reached */
const processBorrowReminders = async (now) => {
  const tomorrowStart = new Date(now);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  tomorrowStart.setHours(0, 0, 0, 0);
  const tomorrowEnd = new Date(tomorrowStart);
  tomorrowEnd.setHours(23, 59, 59, 999);

  const dueSoon = await Borrow.find({
    status: { $in: ["active", "overdue"] },
    dueDate: { $gte: tomorrowStart, $lte: tomorrowEnd },
    dueSoonReminderSent: { $ne: true },
  })
    .populate("borrower", "email fullName name")
    .populate("book", "title");

  for (const b of dueSoon) {
    const userId = b.borrower?._id?.toString();
    if (!userId) continue;

    await notifyBookDueSoon(userId, {
      bookTitle: b.book?.title,
      daysLeft: 1,
      dueDate: b.dueDate,
    });

    if (b.borrower?.email) {
      sendBookReturnReminderEmail(
        b.borrower.email,
        b.borrower.fullName || b.borrower.name,
        b.book?.title,
        1,
        fmtDue(b.dueDate)
      ).catch(console.error);
    }

    await Borrow.findByIdAndUpdate(b._id, { dueSoonReminderSent: true });
  }

  const dueReached = await Borrow.find({
    status: "active",
    dueDate: { $lte: now },
    dueReachedSent: { $ne: true },
  })
    .populate("borrower", "email fullName name")
    .populate("book", "title");

  for (const b of dueReached) {
    const userId = b.borrower?._id?.toString();
    if (!userId) continue;

    b.status = "overdue";
    b.dueReachedSent = true;
    await b.save();

    await notifyBookOverdue(userId, {
      bookTitle: b.book?.title,
      daysOverdue: Math.max(0, Math.floor((now - new Date(b.dueDate)) / 86400000)),
    });

    if (b.borrower?.email) {
      sendBookDueReachedEmail(
        b.borrower.email,
        b.borrower.fullName || b.borrower.name,
        b.book?.title,
        fmtDue(b.dueDate)
      ).catch(console.error);
    }
  }
};

/** Seat reservation: day-before reminder */
const processReservationDayBefore = async (now) => {
  const date = DateTime.fromJSDate(now).setZone(OFFICIAL_TIME_ZONE).plus({ days: 1 }).toISODate();
  const { start: tomorrowStart, end: tomorrowEnd } = officialDateRange(date);

  const upcoming = await Reservation.find({
    status: "pending",
    startTime: { $gte: tomorrowStart, $lte: tomorrowEnd },
    dayBeforeReminderSent: { $ne: true },
  }).populate("user seat");

  for (const r of upcoming) {
    const claimed = await Reservation.findOneAndUpdate(
      { _id: r._id, status: "pending", dayBeforeReminderSent: { $ne: true } },
      { $set: { dayBeforeReminderSent: true } },
      { returnDocument: "after" }
    );
    if (!claimed) continue;
    const userId = resolveUserId(r);
    if (!userId) continue;

    await notifyReservationReminder(userId, {
      seatNumber: r.seat?.seatNumber,
      endTime: r.startTime,
      minutesLeft: 24 * 60,
    });
  }
};

// ───────── START CRON ─────────
export const startReservationCron = () => {
  if (cronStarted) return;
  cronStarted = true;
  console.log("📅 Reservation + borrow reminder cron running...");

  reservationCronTask = cron.schedule("* * * * *", async () => {
    const now = new Date();

    try {
      await processBorrowReminders(now);
      await processReservationDayBefore(now);
      await processReservationEmailJobs(now);

      // Reminder delivery is persisted in a job before the reservation flag is claimed.
      const preStartTarget = new Date(now.getTime() + ARRIVAL_REMINDER_MINUTES * 60_000);

      const preStartReservations = await Reservation.find({
        startTime: { $gt: now, $lte: preStartTarget },
        status: "pending",
        startReminderSent: { $ne: true },
      }).populate("user seat");

      for (const r of preStartReservations) {
        if (r.user?.email) {
          await enqueueReservationEmail({
            reservation: r,
            kind: "arrival",
            recipient: r.user.email,
            payload: {
              name: r.user.fullName || r.user.name,
              seatNumber: r.seat?.seatNumber,
              time: r.startTime,
              minutesLeft: Math.max(1, Math.ceil((new Date(r.startTime).getTime() - now.getTime()) / 60_000)),
            },
          });
        }
        const claimed = await Reservation.findOneAndUpdate(
          { _id: r._id, status: "pending", startReminderSent: { $ne: true } },
          { $set: { startReminderSent: true } },
          { returnDocument: "after" }
        );
        if (!claimed) continue;
        const userId = resolveUserId(r);

        if (userId) await notifyReservationReminder(userId, {
          seatNumber: r.seat?.seatNumber,
          endTime: r.startTime,
          minutesLeft: ARRIVAL_REMINDER_MINUTES,
        });

      }

      // 2. Late warning; the no-show deadline remains separately configurable.
      const warningCutoff = new Date(now.getTime() - LATE_WARNING_MINUTES * 60_000);
      const cancelCutoff = new Date(now.getTime() - NO_SHOW_MINUTES * 60_000);

      const warningReservations = await Reservation.find({
        startTime: { $lte: warningCutoff, $gt: cancelCutoff },
        status: "pending",
        checkedInAt: { $exists: false },
        startWarningSent: { $ne: true },
      }).populate("user seat");

      for (const r of warningReservations) {
        if (r.user?.email) {
          await enqueueReservationEmail({
            reservation: r,
            kind: "late_warning",
            recipient: r.user.email,
            payload: {
              name: r.user.fullName || r.user.name,
              seatNumber: r.seat?.seatNumber,
              time: r.startTime,
              minutesRemaining: Math.max(1, NO_SHOW_MINUTES - LATE_WARNING_MINUTES),
            },
          });
        }
        const claimed = await Reservation.findOneAndUpdate(
          { _id: r._id, status: "pending", startWarningSent: { $ne: true } },
          { $set: { startWarningSent: true } },
          { returnDocument: "after" }
        );
        if (!claimed) continue;
        const userId = resolveUserId(r);

        if (userId) await notifyReservationStartWarning(userId, {
          seatNumber: r.seat?.seatNumber,
          startTime: r.startTime,
        });

      }

      // 3. AUTO NO-SHOW; the conditional transition guarantees one worker wins.
      const expiredReservations = await Reservation.find({
        startTime: { $lte: cancelCutoff },
        status: "pending",
        checkedInAt: { $exists: false },
      }).populate("user seat");

      for (const r of expiredReservations) {
        const updated = await transitionReservationWithEmail({
          reservation: r,
          filter: {
            _id: r._id,
            status: "pending",
            startTime: { $lte: cancelCutoff },
            checkedInAt: { $exists: false },
          },
          update: { $set: { status: "no_show", cancelledAt: now } },
          kind: "no_show",
          payload: {
            name: r.user?.fullName || r.user?.name,
            seatNumber: r.seat?.seatNumber,
            time: r.startTime,
          },
        });
        if (!updated) continue;
        await updated.populate("seat");

        await releaseSeat(r.seat?._id ?? r.seat);

        await notifyNoShow({ ...updated.toObject(), user: r.user });

        socketEmitter.emitReservationCancelled(updated);
      }

      // 4. SESSION END REMINDER
      const endTarget = new Date(now.getTime() + END_REMINDER_MINUTES * 60_000);

      const endingReservations = await Reservation.find({
        endTime: {
          $gte: new Date(endTarget.getTime() - 60_000),
          $lte: new Date(endTarget.getTime() + 60_000),
        },
        status: "active",
        endReminderSent: { $ne: true },
      }).populate("user seat");

      for (const r of endingReservations) {
        if (r.user?.email) {
          await enqueueReservationEmail({
            reservation: r,
            kind: "ending",
            recipient: r.user.email,
            payload: { name: r.user.fullName || r.user.name, seatNumber: r.seat?.seatNumber, time: r.endTime },
          });
        }
        const claimed = await Reservation.findOneAndUpdate(
          { _id: r._id, status: "active", endReminderSent: { $ne: true } },
          { $set: { endReminderSent: true } },
          { returnDocument: "after" }
        );
        if (!claimed) continue;
        const userId = resolveUserId(r);

        if (userId) await notifyReservationReminder(userId, {
          seatNumber: r.seat?.seatNumber,
          endTime: r.endTime,
          minutesLeft: END_REMINDER_MINUTES,
        });

      }

      // 5. AUTO-COMPLETE active sessions past endTime
      const completed = await Reservation.find({
        status: "active",
        endTime: { $lte: now },
      }).populate("user seat");

      for (const r of completed) {
        const updated = await transitionReservationWithEmail({
          reservation: r,
          filter: { _id: r._id, status: "active", endTime: { $lte: now } },
          update: { $set: { status: "completed", checkedOutAt: now } },
          kind: "ended",
          payload: {
            name: r.user?.fullName || r.user?.name,
            seatNumber: r.seat?.seatNumber,
            time: r.endTime,
          },
        });
        if (!updated) continue;
        await releaseSeat(r.seat?._id ?? r.seat);
        socketEmitter.emitReservationUpdated(updated);
      }
    } catch (err) {
      console.error("Cron error:", err.message);
    }
  }, { timezone: OFFICIAL_TIME_ZONE });
};

export const stopReservationCron = () => {
  if (!reservationCronTask) return;
  reservationCronTask.stop();
  reservationCronTask = null;
  cronStarted = false;
};

export default { startReservationCron, stopReservationCron };
