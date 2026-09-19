// server/services/notificationService.js
// ─────────────────────────────────────────────────────────────────────────────
// Central notification factory.
//
// KEY ARCHITECTURAL DECISION (fixes raw-key display bug):
//   Notifications are stored with BOTH the i18n key fields AND pre-resolved
//   English text in `titleResolved` / `messageResolved`.
//
//   The socket payload always includes the resolved text so the frontend
//   can display it immediately, even when the translation tree is incomplete.
//
//   This makes the system bilingual-safe: apps with full i18n translation
//   files use the key-based path; apps without (or during development) fall
//   back to the resolved English strings stored at creation time.
//
// Trigger functions covered:
//   notifyUserLogin, notifyReservationCreated, notifyReservationCancelled,
//   notifyReservationExpired, notifyReservationReminder, notifyCheckinSuccess,
//   notifyBookDueSoon, notifyBookOverdue, notifyBookReturned, notifyBookBorrowed,
//   notifyBookExtended, notifyBookLost, notifyStudentVerified,
//   notifyReservationApproved, notifyNoShow, notifyReservationStartWarning,
//   notifyUserCreated, notifyPostTagged, createNotification,
//   ── Community Groups (added) ──
//   notifyMessageRequestReceived, notifyMessageRequestUnderReview,
//   notifyMessageRequestApproved, notifyMessageRequestRejected,
//   notifyGroupAnnouncement, notifyGroupBroadcast
// ─────────────────────────────────────────────────────────────────────────────

import Notification from "../model/Notification.js";
import NotificationDelivery from "../model/NotificationDelivery.js";
import User from "../model/User.js";
import UniversityStudent from "../model/UniversityStudent.js";

// ── Template registry ─────────────────────────────────────────────────────────
// Each entry maps an i18n key to a template function that produces resolved
// English text. This is the single source of truth for notification copy.
// Add new keys here when adding new trigger functions.
const TEMPLATES = {
  // Login
  "notification.login.title": () => "Welcome back!",
  "notification.login.message": (p) => `Good to see you again${p.name ? `, ${p.name}` : ""}.`,

  // Reservation — user
  "notification.reservationCreated.title": () => "Reservation Confirmed",
  "notification.reservationCreated.message": (p) =>
    `Seat ${p.seatNumber || "—"} has been reserved${p.date ? ` for ${p.date}` : ""}.`,

  // Reservation — admin
  "notification.reservationCreated.adminTitle": () => "New Seat Reservation",
  "notification.reservationCreated.adminMessage": (p) =>
    `${p.studentName || "A student"} reserved Seat ${p.seatNumber || "—"}.`,

  // Cancellation
  "notification.reservationCancelled.title": () => "Reservation Cancelled",
  "notification.reservationCancelled.message": (p) => `Your reservation for Seat ${p.seatNumber || "—"} has been cancelled.`,
  "notification.reservationCancelled.messageByAdmin": (p) => `Your reservation for Seat ${p.seatNumber || "—"} was cancelled by an administrator.`,

  // Expiry / no-show
  "notification.reservationExpired.title": () => "Reservation Expired",
  "notification.reservationExpired.message": (p) => `Your reservation for Seat ${p.seatNumber || "—"} has expired.`,

  "notification.noShow.adminTitle": () => "No-Show Detected",
  "notification.noShow.adminMessage": (p) => `Seat ${p.seatNumber || "—"} was auto-released — student did not check in.`,

  // Start warning
  "notification.reservationStartWarning.title": () => "Check-In Reminder",
  "notification.reservationStartWarning.message": (p) =>
    `Your reservation for Seat ${p.seatNumber || "—"} started at ${p.startTime || "—"}. Please check in now to keep your seat.`,

  // Reminders
  "notification.reservationReminder.title": (p) => `${p.minutesLeft || "—"} Minutes Left`,
  "notification.reservationReminder.message": (p) =>
    `Your session at Seat ${p.seatNumber || "—"} ends at ${p.endTime || "—"}.`,

  // Check-in
  "notification.checkinSuccess.title": () => "Check-In Successful",
  "notification.checkinSuccess.message": (p) => `You have successfully checked in to Seat ${p.seatNumber || "—"}.`,

  // Books
  "notification.bookDueSoon.title": () => "Book Due Soon",
  "notification.bookDueSoon.message": (p) =>
    `"${p.bookTitle || "Your book"}" is due in ${p.daysLeft ?? "a few"} day${p.daysLeft === 1 ? "" : "s"}${p.dueDate ? ` (${p.dueDate})` : ""}.`,

  "notification.bookOverdue.title": () => "Book Overdue",
  "notification.bookOverdue.message": (p) =>
    `"${p.bookTitle || "Your book"}" is ${p.daysOverdue ?? 0} day${p.daysOverdue === 1 ? "" : "s"} overdue. Please return it immediately.`,

  "notification.bookReturned.title": () => "Book Returned",
  "notification.bookReturned.message": (p) => `"${p.bookTitle || "The book"}" has been returned. Thank you!`,

  "notification.bookBorrowed.title": () => "Book Borrowed",
  "notification.bookBorrowed.message": (p) =>
    `You borrowed "${p.bookTitle || "a book"}"${p.dueDate ? `. Return by ${p.dueDate}` : ""}.`,

  "notification.bookExtended.title": () => "Due Date Extended",
  "notification.bookExtended.message": (p) =>
    `The due date for "${p.bookTitle || "your book"}" has been extended${p.dueDate ? ` to ${p.dueDate}` : ""}.`,

  "notification.bookLost.title": () => "Book Marked as Lost",
  "notification.bookLost.message": (p) => `"${p.bookTitle || "A book"}" has been marked as lost. Please contact the library.`,

  // Users
  "notification.userCreated.welcomeTitle": () => "Welcome to the Library!",
  "notification.userCreated.welcomeMessage": (p) => `Hi ${p.name || "there"}, your account is ready. Explore and enjoy!`,

  "notification.userCreated.adminTitle": () => "New User Registered",
  "notification.userCreated.adminMessage": (p) =>
    `${p.name || "A new user"} (${p.email || "—"}) joined as ${p.role || "student"}.`,

  // Verification
  "notification.studentVerified.title": () => "Identity Verified",
  "notification.studentVerified.message": (p) => `${p.name || "Your account"} has been verified. Full access is now enabled.`,

  // Approval
  "notification.reservationApproved.title": () => "Reservation Approved",
  "notification.reservationApproved.message": (p) => `Your reservation for Seat ${p.seatNumber || "—"} has been approved.`,

  "notification.reservationExtended.title": () => "Reservation Extended",
  "notification.reservationExtended.message": (p) =>
    `Your session at Seat ${p.seatNumber || "—"} has been extended${p.endTime ? ` until ${p.endTime}` : ""}.`,

  // Community post — tagged semester / general notify
  "notification.postTagged.title": (p) => `New Post${p.tag ? ` in ${p.tag}` : ""}`,
  "notification.postTagged.message": (p) =>
    `${p.authorName || "Someone"} shared a new post${p.excerpt ? `: "${p.excerpt}"` : "."}`,

  // Chat Messages
  "notification.chatMessage.title": (p) => `New message from ${p.senderName || "someone"}`,
  "notification.chatMessage.message": (p) => `${p.text || "You received a new message."}`,

  // ── Community Groups (added) ─────────────────────────────────────────────
  // Student message-request lifecycle
  "notification.messageRequestReceived.title": () => "Your request has been received",
  "notification.messageRequestReceived.message": (p) =>
    `Your message request in "${p.groupName || "the group"}" is awaiting review.`,

  "notification.messageRequestUnderReview.title": () => "New message request",
  "notification.messageRequestUnderReview.message": (p) =>
    `${p.studentName || "A student"} submitted a message request in "${p.groupName || "the group"}".`,

  "notification.messageRequestApproved.title": () => "Your request has been approved",
  "notification.messageRequestApproved.message": (p) =>
    `Your message in "${p.groupName || "the group"}" is now a published announcement.`,

  "notification.messageRequestRejected.title": () => "Your request has been rejected",
  "notification.messageRequestRejected.message": (p) => p.reason || "Your message request was not approved.",

  // Official announcement fan-out (general + structured link types)
  "notification.groupAnnouncement.title": () => "New university announcement",
  "notification.groupAnnouncement.message": (p) =>
    `New announcement in "${p.groupName || "your group"}"${p.excerpt ? `: "${p.excerpt}"` : "."}`,

  "notification.groupAnnouncement.meetingTitle": () => "A meeting link has been shared",
  "notification.groupAnnouncement.meetingMessage": (p) =>
    `A meeting was shared in "${p.groupName || "your group"}".`,

  "notification.groupAnnouncement.whiteboardTitle": () => "A whiteboard session has been shared",
  "notification.groupAnnouncement.whiteboardMessage": (p) =>
    `A whiteboard session was shared in "${p.groupName || "your group"}".`,

  "notification.groupAnnouncement.codingLabTitle": () => "A coding lab has been shared",
  "notification.groupAnnouncement.codingLabMessage": (p) =>
    `A coding lab was shared in "${p.groupName || "your group"}".`,

  "notification.groupAnnouncement.examTitle": () => "An exam has been announced",
  "notification.groupAnnouncement.examMessage": (p) =>
    `An exam was announced in "${p.groupName || "your group"}".`,
};

/**
 * Resolve a key + params to a readable English string.
 * Falls back to the key itself if the template is missing (should never happen
 * in production once all keys are registered above).
 */
const resolveTemplate = (key, params = {}) => {
  const fn = TEMPLATES[key];
  if (typeof fn === "function") {
    try { return fn(params); } catch (_) { /* fall through */ }
  }
  // Last resort: return key so engineers notice the gap in TEMPLATES
  return key;
};

// ── Socket emit ───────────────────────────────────────────────────────────────
const emit = async (deliveries, notif) => {
  try {
    const { getIO } = await import("../socket/socketEmitter.js");
    const io = getIO();

    deliveries.forEach((d) => {
      io.to(`user:${d.userId.toString()}`).emit("notification:new", {
        // Delivery identity
        _id: d._id,
        deliveryId: d._id,
        notificationId: notif._id,

        // i18n key fields (for clients with full translation files)
        titleKey: notif.titleKey,
        messageKey: notif.messageKey,
        titleParams: notif.titleParams ?? {},
        messageParams: notif.messageParams ?? {},

        // Pre-resolved text (always usable, no translation file required)
        // This is the FIX for raw keys showing in the admin panel
        title: notif.titleResolved,
        message: notif.messageResolved,

        type: notif.type,
        actionUrl: notif.actionUrl ?? null,
        isRead: false,
        createdAt: notif.createdAt,
      });
    });
  } catch (_) {
    // Socket not available (e.g. during tests) — silent fail
  }
};

// ── FCM Push Dispatch (Firebase Admin SDK – HTTP v1) ─────────────────────────
const sendFcmPush = async (userIds, title, body, actionUrl, notifId) => {
  try {
    const users = await User.find({ _id: { $in: userIds } }).select("+fcmTokens").lean();

    // Build a flat list of { token, userId } pairs for targeted cleanup later
    const tokenEntries = users.flatMap((u) =>
      (u.fcmTokens || []).filter(Boolean).map((t) => ({ token: t, userId: u._id.toString() }))
    );

    if (tokenEntries.length === 0) {
      console.log("[FCM Push] No registered FCM tokens for these users — skipping push.");
      return;
    }

    // Lazy-import Admin SDK — avoids crash if firebase-admin is not installed yet
    let messaging;
    try {
      const { getAdminMessaging } = await import("../config/firebase.js");
      messaging = getAdminMessaging();
    } catch (importErr) {
      console.warn("[FCM Push] firebase-admin not available:", importErr.message);
      return;
    }

    if (!messaging) {
      console.warn("[FCM Push] Firebase Admin SDK not initialized — push skipped.");
      return;
    }

    const tokens = tokenEntries.map((e) => e.token);

    // FCM HTTP v1 MulticastMessage schema
    const message = {
      tokens,
      notification: {
        title,
        body,
      },
      data: {
        title,
        body,
        url: actionUrl || "/",
        notificationId: String(notifId || ""),
      },
      webpush: {
        notification: {
          title,
          body,
          icon: "/favicon.ico",
          click_action: actionUrl ? `${process.env.CLIENT_URL || ""}${actionUrl}` : undefined,
        },
        fcm_options: {
          link: actionUrl ? `${process.env.CLIENT_URL || ""}${actionUrl}` : undefined,
        },
      },
      android: {
        priority: "high",
        notification: {
          title,
          body,
          icon: "ic_notification",
          click_action: "FLUTTER_NOTIFICATION_CLICK",
        },
      },
      apns: {
        payload: {
          aps: {
            alert: { title, body },
            sound: "default",
          },
        },
      },
    };

    const response = await messaging.sendEachForMulticast(message);

    const successCount = response.responses.filter((r) => r.success).length;
    const failureCount = response.responses.filter((r) => !r.success).length;
    console.log(`[FCM Push Result] ${tokens.length} target(s) — success: ${successCount}, failure: ${failureCount}`);

    // ── Token Cleanup: remove expired / unregistered tokens ──────────────────
    const invalidTokens = [];
    response.responses.forEach((r, idx) => {
      if (!r.success) {
        const errCode = r.error?.code || "";
        const isInvalid =
          errCode.includes("registration-token-not-registered") ||
          errCode.includes("invalid-registration-token") ||
          errCode === "messaging/registration-token-not-registered" ||
          errCode === "messaging/invalid-registration-token";

        if (isInvalid) {
          invalidTokens.push(tokenEntries[idx].token);
          console.log(`[FCM Token Cleanup] Stale token detected: ${tokenEntries[idx].token.slice(0, 15)}...`);
        } else if (r.error) {
          console.warn(`[FCM Push Error] Token ${tokenEntries[idx].token.slice(0, 15)}...: ${r.error.code} – ${r.error.message}`);
        }
      }
    });

    if (invalidTokens.length > 0) {
      await User.updateMany(
        { _id: { $in: userIds } },
        { $pull: { fcmTokens: { $in: invalidTokens } } }
      );
      console.log(`[FCM Token Cleanup] Removed ${invalidTokens.length} expired token(s) from the database.`);
    }
  } catch (err) {
    console.error("[FCM Push Dispatch Error]:", err.message);
  }
};

// ── Internal send ─────────────────────────────────────────────────────────────
const _send = async ({
  titleKey, messageKey,
  titleParams = {}, messageParams = {},
  type, actionUrl = null,
  userIds, scheduledAt = null,
}) => {
  if (!userIds || userIds.length === 0) return null;

  // Resolve English text at creation time so it is always available
  const titleResolved = resolveTemplate(titleKey, titleParams);
  const messageResolved = resolveTemplate(messageKey, messageParams);

  const notif = await Notification.create({
    titleKey,
    messageKey,
    titleParams,
    messageParams,
    titleResolved,    // stored for admin panel and socket payloads
    messageResolved,  // stored for admin panel and socket payloads
    type,
    actionUrl,
    recipientType: userIds.length === 1 ? "specific_users" : "all",
    specificRecipients: userIds,
    status: scheduledAt ? "scheduled" : "sent",
    sentAt: scheduledAt ? null : new Date(),
    scheduledAt: scheduledAt ?? null,
  });

  if (scheduledAt) return notif;

  const now = new Date();
  const docs = userIds.map((uid) => ({
    notificationId: notif._id,
    userId: uid,
    delivered: true,
    deliveredAt: now,
  }));

  const inserted = await NotificationDelivery.insertMany(docs, { ordered: false });

  await Notification.findByIdAndUpdate(notif._id, {
    "deliveryStats.total": inserted.length,
    "deliveryStats.readCount": 0,
  });

  await emit(inserted, notif);
  sendFcmPush(userIds, titleResolved, messageResolved, actionUrl, notif._id);
  return notif;
};

// ── Admin IDs helper ──────────────────────────────────────────────────────────
const _adminIds = async () => {
  const admins = await User.find({ role: "admin" }, "_id").lean();
  return admins.map((a) => a._id.toString());
};

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC TRIGGER FUNCTIONS
// ─────────────────────────────────────────────────────────────────────────────

export const notifyUserLogin = async (userId, { name } = {}) =>
  _send({
    titleKey: "notification.login.title",
    messageKey: "notification.login.message",
    messageParams: { name: name ?? "" },
    type: "system",
    actionUrl: "/dashboard",
    userIds: [userId.toString()],
  });

export const notifyReservationCreated = async (reservation, user) => {
  const userId = user._id.toString();
  const params = {
    seatNumber: reservation.seat?.seatNumber ?? reservation.seatNumber ?? "",
    date: reservation.startTime
      ? new Date(reservation.startTime).toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : "",
  };

  await _send({
    titleKey: "notification.reservationCreated.title",
    messageKey: "notification.reservationCreated.message",
    messageParams: params,
    type: "reservation_created",
    actionUrl: "/my-reservations",
    userIds: [userId],
  });

  const adminIds = await _adminIds();
  if (adminIds.length > 0) {
    await _send({
      titleKey: "notification.reservationCreated.adminTitle",
      messageKey: "notification.reservationCreated.adminMessage",
      messageParams: { studentName: user.name ?? "", seatNumber: reservation.seat?.seatNumber ?? "" },
      type: "reservation_created",
      actionUrl: "/admin/reservations",
      userIds: adminIds,
    });
  }
};

export const notifyReservationCancelled = async (reservation, cancelledBy = "user") => {
  const userId = reservation.user?._id?.toString()
    ?? reservation.user?.toString()
    ?? reservation.userId?.toString();
  if (!userId) return;

  await _send({
    titleKey: "notification.reservationCancelled.title",
    messageKey: cancelledBy === "admin"
      ? "notification.reservationCancelled.messageByAdmin"
      : "notification.reservationCancelled.message",
    messageParams: { seatNumber: reservation.seat?.seatNumber ?? "" },
    type: "reservation_cancelled",
    actionUrl: "/my-reservations",
    userIds: [userId],
  });
};

export const notifyReservationExpired = async (reservation) => {
  const userId = reservation.user?._id?.toString()
    ?? reservation.user?.toString()
    ?? reservation.userId?.toString();
  if (!userId) return;

  await _send({
    titleKey: "notification.reservationExpired.title",
    messageKey: "notification.reservationExpired.message",
    messageParams: { seatNumber: reservation.seat?.seatNumber ?? "" },
    type: "reservation_expired",
    actionUrl: "/my-reservations",
    userIds: [userId],
  });
};

export const notifyNoShow = async (reservation) => {
  const userId = reservation.user?._id?.toString()
    ?? reservation.user?.toString()
    ?? reservation.userId?.toString();

  if (userId) {
    await _send({
      titleKey: "notification.reservationExpired.title",
      messageKey: "notification.reservationExpired.message",
      messageParams: { seatNumber: reservation.seat?.seatNumber ?? "" },
      type: "reservation_noshow",
      actionUrl: "/my-reservations",
      userIds: [userId],
    });
  }

  const adminIds = await _adminIds();
  if (adminIds.length > 0) {
    await _send({
      titleKey: "notification.noShow.adminTitle",
      messageKey: "notification.noShow.adminMessage",
      messageParams: { seatNumber: reservation.seat?.seatNumber ?? "" },
      type: "reservation_noshow",
      actionUrl: "/admin/reservations",
      userIds: adminIds,
    });
  }
};

export const notifyReservationStartWarning = async (userId, { seatNumber, startTime }) =>
  _send({
    titleKey: "notification.reservationStartWarning.title",
    messageKey: "notification.reservationStartWarning.message",
    messageParams: {
      seatNumber: seatNumber ?? "",
      startTime: startTime
        ? new Date(startTime).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
        : "",
    },
    type: "reservation_start_warning",
    actionUrl: "/my-reservations",
    userIds: [userId.toString()],
  });

export const notifyReservationReminder = async (userId, { seatNumber, endTime, minutesLeft }) => {
  const type = minutesLeft === 15 ? "reservation_reminder_15" : "reservation_reminder_10";
  return _send({
    titleKey: "notification.reservationReminder.title",
    messageKey: "notification.reservationReminder.message",
    titleParams: { minutesLeft },
    messageParams: {
      seatNumber: seatNumber ?? "",
      minutesLeft,
      endTime: endTime
        ? new Date(endTime).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
        : "",
    },
    type,
    actionUrl: "/my-reservations",
    userIds: [userId.toString()],
  });
};

export const notifyCheckinSuccess = async (userId, { seatNumber } = {}) =>
  _send({
    titleKey: "notification.checkinSuccess.title",
    messageKey: "notification.checkinSuccess.message",
    messageParams: { seatNumber: seatNumber ?? "" },
    type: "checkin_success",
    actionUrl: "/my-reservations",
    userIds: [userId.toString()],
  });

export const notifyBookDueSoon = async (userId, { bookTitle, daysLeft, dueDate } = {}) =>
  _send({
    titleKey: "notification.bookDueSoon.title",
    messageKey: "notification.bookDueSoon.message",
    messageParams: {
      bookTitle: bookTitle ?? "",
      daysLeft: daysLeft ?? 0,
      dueDate: dueDate
        ? new Date(dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })
        : "",
    },
    type: "book_due_soon",
    actionUrl: "/e-library",
    userIds: [userId.toString()],
  });

export const notifyBookOverdue = async (userId, { bookTitle, daysOverdue } = {}) =>
  _send({
    titleKey: "notification.bookOverdue.title",
    messageKey: "notification.bookOverdue.message",
    messageParams: { bookTitle: bookTitle ?? "", daysOverdue: daysOverdue ?? 0 },
    type: "book_overdue",
    actionUrl: "/e-library",
    userIds: [userId.toString()],
  });

export const notifyBookReturned = async (userId, { bookTitle } = {}) =>
  _send({
    titleKey: "notification.bookReturned.title",
    messageKey: "notification.bookReturned.message",
    messageParams: { bookTitle: bookTitle ?? "" },
    type: "book_returned",
    actionUrl: "/e-library",
    userIds: [userId.toString()],
  });

export const notifyBookBorrowed = async (userId, { bookTitle, dueDate } = {}) =>
  _send({
    titleKey: "notification.bookBorrowed.title",
    messageKey: "notification.bookBorrowed.message",
    messageParams: {
      bookTitle: bookTitle ?? "",
      dueDate: dueDate
        ? new Date(dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })
        : "",
    },
    type: "book_borrowed",
    actionUrl: "/e-library",
    userIds: [userId.toString()],
  });

export const notifyBookExtended = async (userId, { bookTitle, dueDate } = {}) =>
  _send({
    titleKey: "notification.bookExtended.title",
    messageKey: "notification.bookExtended.message",
    messageParams: {
      bookTitle: bookTitle ?? "",
      dueDate: dueDate
        ? new Date(dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })
        : "",
    },
    type: "book_extended",
    actionUrl: "/e-library",
    userIds: [userId.toString()],
  });

export const notifyBookLost = async (userId, { bookTitle } = {}) =>
  _send({
    titleKey: "notification.bookLost.title",
    messageKey: "notification.bookLost.message",
    messageParams: { bookTitle: bookTitle ?? "" },
    type: "book_lost",
    actionUrl: "/e-library",
    userIds: [userId.toString()],
  });

export const notifyStudentVerified = async (userId, { name } = {}) =>
  _send({
    titleKey: "notification.studentVerified.title",
    messageKey: "notification.studentVerified.message",
    messageParams: { name: name ?? "" },
    type: "student_verified",
    actionUrl: "/dashboard",
    userIds: [userId.toString()],
  });

export const notifyReservationApproved = async (userId, { seatNumber } = {}) =>
  _send({
    titleKey: "notification.reservationApproved.title",
    messageKey: "notification.reservationApproved.message",
    messageParams: { seatNumber: seatNumber ?? "" },
    type: "reservation_approved",
    actionUrl: "/my-reservations",
    userIds: [userId.toString()],
  });

export const notifyReservationExtended = async (userId, { seatNumber, endTime } = {}) =>
  _send({
    titleKey: "notification.reservationExtended.title",
    messageKey: "notification.reservationExtended.message",
    messageParams: {
      seatNumber: seatNumber ?? "",
      endTime: endTime
        ? new Date(endTime).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
        : "",
    },
    type: "reservation_extended",
    actionUrl: "/my-reservations",
    userIds: [userId.toString()],
  });

export const notifyUserCreated = async (newUser) => {
  const userId = newUser._id.toString();

  await _send({
    titleKey: "notification.userCreated.welcomeTitle",
    messageKey: "notification.userCreated.welcomeMessage",
    messageParams: { name: newUser.name ?? "" },
    type: "user_created",
    actionUrl: "/dashboard",
    userIds: [userId],
  });

  const adminIds = await _adminIds();
  if (adminIds.length > 0) {
    await _send({
      titleKey: "notification.userCreated.adminTitle",
      messageKey: "notification.userCreated.adminMessage",
      messageParams: {
        name: newUser.name ?? "",
        email: newUser.email ?? "",
        role: newUser.role ?? "student",
      },
      type: "user_created",
      actionUrl: "/admin/users",
      userIds: adminIds,
    });
  }
};

// ── Community post tagging ──────────────────────────────────────────────────
// Tags on a post look like "Sem1".."Sem8" or "General" (see WritePostModal's
// SEMESTER_TAGS). Students live in the UniversityStudent collection with a
// *numeric* `semester` field (1-8) and a `userId` pointing at their User
// account — Notification delivery always targets a User _id, so we resolve
// UniversityStudent -> userId before sending.
const parseSemesterNumber = (tag) => {
  const match = /^Sem(\d+)$/i.exec(tag ?? "");
  return match ? parseInt(match[1], 10) : null;
};

/**
 * Notify students whose semester matches the post's tag(s).
 * - If the post is tagged "General" (or has no Sem1..Sem8 tag), every
 *   active, claimed student is notified.
 * - Otherwise, only students in the matching semester(s) are notified.
 * - The post's own author is always excluded.
 */
export const notifyPostTagged = async (post, author, tags = []) => {
  const semesterNumbers = (tags ?? [])
    .map(parseSemesterNumber)
    .filter((n) => n !== null);

  const isGeneral = tags?.includes("General") || semesterNumbers.length === 0;

  const filter = {
    status: "active",
    userId: { $ne: null }, // only students who have claimed/linked a User account
  };
  if (!isGeneral) filter.semester = { $in: semesterNumbers };

  const students = await UniversityStudent.find(filter, "userId").lean();

  const authorId = author._id.toString();
  const userIds = students
    .map((s) => s.userId?.toString())
    .filter((id) => id && id !== authorId);

  if (!userIds.length) return null;

  return _send({
    titleKey: "notification.postTagged.title",
    messageKey: "notification.postTagged.message",
    titleParams: { tag: isGeneral ? "General" : `Sem${semesterNumbers[0]}` },
    messageParams: {
      authorName: author.name ?? author.fullName ?? "Someone",
      excerpt: (post.title || post.content || "").slice(0, 80),
    },
    type: "community_post",
    actionUrl: `/community/post/${post._id}`,
    userIds,
  });
};

/**
 * Generic — used by the admin "Send Notification" panel.
 * titleKey / messageKey may be plain text strings when sent from the admin UI.
 */
export const createNotification = async ({
  titleKey, messageKey,
  titleParams = {}, messageParams = {},
  type = "announcement",
  recipientType = "all",
  specificRecipients = [],
  actionUrl = null,
  scheduledAt = null,
}) => {
  let userIds = [];

  if (recipientType === "specific_users") {
    userIds = specificRecipients.map((id) => id.toString());
  } else {
    const filter = {};
    if (recipientType === "user") filter.role = "student";
    if (recipientType === "admin") filter.role = "admin";
    if (recipientType === "both") filter.role = { $in: ["student", "admin"] };
    const users = await User.find(filter, "_id").lean();
    userIds = users.map((u) => u._id.toString());
  }

  return _send({
    titleKey, messageKey, titleParams, messageParams,
    type, actionUrl, userIds, scheduledAt,
  });
};

export const countForUser = async (userId) =>
  NotificationDelivery.countDocuments({
    userId,
    isRead: false,
    dismissed: { $ne: true },
  });

// ─────────────────────────────────────────────────────────────────────────────
// COMMUNITY GROUPS TRIGGERS (added)
// ─────────────────────────────────────────────────────────────────────────────
// These implement the spec's "Students receive notifications when..." list and
// the group Management > Broadcast Notifications feature. They reuse `_send`
// and `createNotification` exactly like every trigger above — no second
// notification system, no Firebase-admin dependency. If/when push delivery is
// added, it belongs inside `emit()` (or a sibling step called from `_send`),
// so every trigger — reservations, books, and groups alike — gets it for free
// instead of duplicating push logic per feature.

/** "Your request has been received." */
export const notifyMessageRequestReceived = async (studentId, { groupName } = {}) =>
  _send({
    titleKey: "notification.messageRequestReceived.title",
    messageKey: "notification.messageRequestReceived.message",
    messageParams: { groupName: groupName ?? "" },
    type: "message_request_received",
    actionUrl: "/community/groups",
    userIds: [studentId.toString()],
  });

/** "An administrator is reviewing your request." — sent to the group's group_admins. */
export const notifyMessageRequestUnderReview = async (adminIds, { studentName, groupName, groupId } = {}) =>
  _send({
    titleKey: "notification.messageRequestUnderReview.title",
    messageKey: "notification.messageRequestUnderReview.message",
    messageParams: { studentName: studentName ?? "", groupName: groupName ?? "" },
    type: "message_request_pending",
    actionUrl: groupId ? `/community/groups/${groupId}` : "/community/groups",
    userIds: (adminIds ?? []).map((id) => id.toString()),
  });

/** "Your request has been approved." */
export const notifyMessageRequestApproved = async (studentId, { groupName, groupId } = {}) =>
  _send({
    titleKey: "notification.messageRequestApproved.title",
    messageKey: "notification.messageRequestApproved.message",
    messageParams: { groupName: groupName ?? "" },
    type: "message_request_approved",
    actionUrl: groupId ? `/community/groups/${groupId}` : "/community/groups",
    userIds: [studentId.toString()],
  });

/** "Your request has been rejected." — reason is shown to the student verbatim. */
export const notifyMessageRequestRejected = async (studentId, { groupName, reason } = {}) =>
  _send({
    titleKey: "notification.messageRequestRejected.title",
    messageKey: "notification.messageRequestRejected.message",
    messageParams: { groupName: groupName ?? "", reason: reason ?? "" },
    type: "message_request_rejected",
    actionUrl: "/community/groups",
    userIds: [studentId.toString()],
  });

/**
 * Fan-out for "A new university announcement has been published." and the
 * structured variants — "A meeting/coding lab/exam/whiteboard has been shared."
 * `kind` picks which template pair to use; everything else about delivery
 * (socket emit, delivery-count tracking) is identical to every other trigger.
 *
 * @param {Object} group   - Mongoose Group doc (needs .members, .name, ._id)
 * @param {Object} message - the created Message doc (needs .authorId, .text)
 * @param {"general"|"meeting"|"whiteboard"|"coding_lab"|"exam"} [kind]
 */
export const notifyGroupAnnouncement = async (group, message, kind = "general") => {
  const KEY_MAP = {
    general: { title: "notification.groupAnnouncement.title", message: "notification.groupAnnouncement.message" },
    meeting: { title: "notification.groupAnnouncement.meetingTitle", message: "notification.groupAnnouncement.meetingMessage" },
    whiteboard: { title: "notification.groupAnnouncement.whiteboardTitle", message: "notification.groupAnnouncement.whiteboardMessage" },
    coding_lab: { title: "notification.groupAnnouncement.codingLabTitle", message: "notification.groupAnnouncement.codingLabMessage" },
    exam: { title: "notification.groupAnnouncement.examTitle", message: "notification.groupAnnouncement.examMessage" },
  };
  const { title, message: messageKey } = KEY_MAP[kind] ?? KEY_MAP.general;

  const authorId = message.authorId?.toString?.() ?? message.authorId;
  const userIds = (group.members ?? [])
    .filter((m) => m.status === "active" && m.user.toString() !== authorId)
    .map((m) => m.user.toString());

  if (!userIds.length) return null;

  return _send({
    titleKey: title,
    messageKey,
    messageParams: { groupName: group.name, excerpt: (message.text || "").slice(0, 80) },
    type: "announcement",
    actionUrl: `/community/groups/${group._id}`,
    userIds,
  });
};

/**
 * Management > Broadcast Notifications. Unlike the templated triggers above,
 * a broadcast's title/body are free text typed by a group_admin — so this
 * goes through `createNotification` (which already supports plain-text
 * titleKey/messageKey, per its own docstring) rather than the TEMPLATES map.
 */
export const notifyGroupBroadcast = async ({ group, title, body, senderId }) => {
  const senderIdStr = senderId?.toString?.() ?? senderId;
  const userIds = (group.members ?? [])
    .filter((m) => m.status === "active" && m.user.toString() !== senderIdStr)
    .map((m) => m.user.toString());

  if (!userIds.length) return null;

  return createNotification({
    titleKey: title,
    messageKey: body,
    type: "announcement",
    recipientType: "specific_users",
    specificRecipients: userIds,
    actionUrl: `/community/groups/${group._id}`,
  });
};

export const notifyNewChatMessage = async (conversation, message, senderName) => {
  const senderIdStr = message.sender?.toString?.() ?? message.sender;
  const userIds = (conversation.participants ?? [])
    .filter((m) => m.user.toString() !== senderIdStr)
    .map((m) => m.user.toString());

  if (!userIds.length) return null;

  const titlePrefix = conversation.type === "group" ? `${conversation.name}: ` : "";
  const title = `notification.chatMessage.title`;
  const messageKey = `notification.chatMessage.message`;

  return _send({
    titleKey: title,
    messageKey,
    titleParams: { senderName: titlePrefix + (senderName || "someone") },
    messageParams: { text: (message.text || "").slice(0, 80) },
    type: "chat",
    actionUrl: `/community/chats`,
    userIds,
  });
};
