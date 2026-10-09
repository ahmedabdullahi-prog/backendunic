import cron from "node-cron";
import Reservation from "../model/Reservation.js";
import Seat from "../model/Seat.js";
import Borrow from "../model/Borrow.js";
import {
  sendReservation10minEmail,
  sendReservationStartWarningEmail,
  sendReservationAutoCancelledEmail,
  sendBookReturnReminderEmail,
  sendBookDueReachedEmail,
} from "./emailService.js";
import {
  notifyReservationReminder,
  notifyReservationStartWarning,
  notifyNoShow,
  notifyBookDueSoon,
  notifyBookOverdue,
} from "./notificationService.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { updateReservationStatus } from "./reservation.service.js";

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
  const tomorrowStart = new Date(now);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  tomorrowStart.setHours(0, 0, 0, 0);
  const tomorrowEnd = new Date(tomorrowStart);
  tomorrowEnd.setHours(23, 59, 59, 999);

  const upcoming = await Reservation.find({
    status: "pending",
    startTime: { $gte: tomorrowStart, $lte: tomorrowEnd },
    dayBeforeReminderSent: { $ne: true },
  }).populate("user seat");

  for (const r of upcoming) {
    const userId = resolveUserId(r);
    if (!userId) continue;

    await notifyReservationReminder(userId, {
      seatNumber: r.seat?.seatNumber,
      endTime: r.startTime,
      minutesLeft: 24 * 60,
    });

    if (r.user?.email) {
      sendReservation10minEmail(
        r.user.email,
        r.user.fullName || r.user.name,
        r.seat?.seatNumber,
        r.startTime
      ).catch(console.error);
    }

    await Reservation.findByIdAndUpdate(r._id, { dayBeforeReminderSent: true });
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
      await updateReservationStatus();
      await processBorrowReminders(now);
      await processReservationDayBefore(now);

      // 1. PRE-START REMINDER (10 min before start)
      const preStartTarget = new Date(now.getTime() + 10 * 60 * 1000);

      const preStartReservations = await Reservation.find({
        startTime: {
          $gte: new Date(preStartTarget.getTime() - 60_000),
          $lte: new Date(preStartTarget.getTime() + 60_000),
        },
        status: "pending",
        startReminderSent: { $ne: true },
      }).populate("user seat");

      for (const r of preStartReservations) {
        const userId = resolveUserId(r);
        if (!userId) continue;

        await notifyReservationReminder(userId, {
          seatNumber: r.seat?.seatNumber,
          endTime: r.startTime,
          minutesLeft: 10,
        });

        if (r.user?.email) {
          sendReservation10minEmail(
            r.user.email,
            r.user.fullName || r.user.name,
            r.seat?.seatNumber,
            r.startTime
          ).catch(console.error);
        }

        await Reservation.findByIdAndUpdate(r._id, { startReminderSent: true });
      }

      // 2. START WARNING (10 min after start, no check-in)
      const warningCutoff = new Date(now.getTime() - 10 * 60 * 1000);

      const warningReservations = await Reservation.find({
        startTime: { $lte: warningCutoff },
        status: "pending",
        checkedInAt: { $exists: false },
        startWarningSent: { $ne: true },
      }).populate("user seat");

      for (const r of warningReservations) {
        const userId = resolveUserId(r);
        if (!userId) continue;

        await notifyReservationStartWarning(userId, {
          seatNumber: r.seat?.seatNumber,
          startTime: r.startTime,
        });

        if (r.user?.email) {
          sendReservationStartWarningEmail(
            r.user.email,
            r.user.fullName || r.user.name,
            r.seat?.seatNumber,
            r.startTime
          ).catch(console.error);
        }

        await Reservation.findByIdAndUpdate(r._id, { startWarningSent: true });
      }

      // 3. AUTO NO-SHOW (15 min after start)
      const cancelCutoff = new Date(now.getTime() - 15 * 60 * 1000);

      const expiredReservations = await Reservation.find({
        startTime: { $lte: cancelCutoff },
        status: "pending",
        checkedInAt: { $exists: false },
      }).populate("user seat");

      for (const r of expiredReservations) {
        const updated = await Reservation.findByIdAndUpdate(
          r._id,
          { status: "no_show", cancelledAt: now },
          { returnDocument: "after" }
        ).populate("seat");

        await releaseSeat(r.seat?._id ?? r.seat);

        await notifyNoShow({ ...r.toObject(), status: "no_show" });

        if (r.user?.email) {
          sendReservationAutoCancelledEmail(
            r.user.email,
            r.user.fullName || r.user.name,
            r.seat?.seatNumber,
            r.startTime
          ).catch(console.error);
        }

        if (updated) {
          socketEmitter.emitReservationCancelled(updated);
        }
      }

      // 4. SESSION END REMINDER (10 min before end)
      const endTarget = new Date(now.getTime() + 10 * 60 * 1000);

      const endingReservations = await Reservation.find({
        endTime: {
          $gte: new Date(endTarget.getTime() - 60_000),
          $lte: new Date(endTarget.getTime() + 60_000),
        },
        status: "active",
        endReminderSent: { $ne: true },
      }).populate("user seat");

      for (const r of endingReservations) {
        const userId = resolveUserId(r);
        if (!userId) continue;

        await notifyReservationReminder(userId, {
          seatNumber: r.seat?.seatNumber,
          endTime: r.endTime,
          minutesLeft: 10,
        });

        if (r.user?.email) {
          sendReservation10minEmail(
            r.user.email,
            r.user.fullName || r.user.name,
            r.seat?.seatNumber,
            r.endTime
          ).catch(console.error);
        }

        await Reservation.findByIdAndUpdate(r._id, { endReminderSent: true });
      }

      // 5. AUTO-COMPLETE active sessions past endTime
      const completed = await Reservation.find({
        status: "active",
        endTime: { $lte: now },
      }).populate("seat");

      for (const r of completed) {
        const updated = await Reservation.findByIdAndUpdate(
          r._id,
          { status: "completed", checkedOutAt: now },
          { returnDocument: "after" }
        );
        await releaseSeat(r.seat?._id ?? r.seat);
        if (updated) socketEmitter.emitReservationUpdated(updated);
      }
    } catch (err) {
      console.error("Cron error:", err.message);
    }
  });
};

export const stopReservationCron = () => {
  if (!reservationCronTask) return;
  reservationCronTask.stop();
  reservationCronTask = null;
  cronStarted = false;
};

export default { startReservationCron, stopReservationCron };
