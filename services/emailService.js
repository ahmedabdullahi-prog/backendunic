import nodemailer from "nodemailer";
import {
  welcomeEmail,
  verificationCodeEmail,
  passwordResetCodeEmail,
  reservationCreatedEmail,
  reservationReminderEmail,
  reservationStartWarningEmail,
  reservationAutoCancelledEmail,
  bookBorrowedEmail,
  bookReturnReminderEmail,
  bookDueReachedEmail,
} from "../utils/emailTemplates.js";

// ─── Transport ────────────────────────────────────────────────────────────
// Required env vars:
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS
// Optional:
//   SMTP_SECURE     ("true" for port 465, otherwise leave unset/false for STARTTLS on 587)
//   EMAIL_FROM      (defaults to SMTP_USER if not set)
//   EMAIL_FROM_NAME (defaults to "UNICORE")

const host = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
const port = Number(process.env.SMTP_PORT || 587);
const secure = String(process.env.SMTP_SECURE || "false").toLowerCase() === "true" || port === 465;
const user = process.env.SMTP_USER?.trim();
const pass = process.env.SMTP_PASS?.trim();
const fromAddress = process.env.EMAIL_FROM?.trim() || user;
const fromName = process.env.EMAIL_FROM_NAME?.trim() || "UNICORE";
const normalizedFromAddress = fromAddress?.trim().toLowerCase();

let transporter = null;

function getTransporter() {
  if (!host || !user || !pass) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
      requireTLS: true,
      connectionTimeout: 20000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
  }
  return transporter;
}

// Call this once at server startup if you want an early, clear error
// instead of finding out on the first real send.
export async function verifySmtpConnection() {
  const t = getTransporter();
  if (!t) {
    console.warn("[SMTP] Not configured — SMTP_HOST/SMTP_USER/SMTP_PASS are incomplete.");
    return false;
  }
  try {
    await t.verify();
    console.log(`[SMTP] ✅ Connection verified for ${host}:${port}`);
    return true;
  } catch (error) {
    console.error("[SMTP] ❌ Connection failed:", error?.message || error);
    return false;
  }
}

// ─── Core sender ───────────────────────────────────────────────────────────
/**
 * @param {string} to
 * @param {string} subject
 * @param {string} html   - fully-rendered HTML from utils/emailTemplates.js
 * @param {string} [text] - optional plain-text fallback for clients that
 *                           don't render HTML (spam filters use this too)
 */
export async function sendEmail({ to, subject, html, text }) {
  const t = getTransporter();

  if (!t) {
    console.warn(`[SMTP] Skipped sending email to ${to} ("${subject}") — SMTP environment variables are incomplete.`);
    return { skipped: true, reason: "smtp-not-configured" };
  }

  try {
    const result = await t.sendMail({
      from: {
        name: fromName,
        address: normalizedFromAddress || user,
      },
      replyTo: normalizedFromAddress || user,
      to,
      subject,
      html,
      text: text || subject,
      headers: {
        "X-Priority": "3",
        "X-Mailer": "UNICORE Mailer",
        "List-Unsubscribe": "mailto:axmedclaahi800@gmail.com",
      },
      envelope: {
        from: normalizedFromAddress || user,
        to,
      },
    });
    console.log(`[SMTP] ✅ Email sent to ${to} | Subject: "${subject}" | messageId: ${result.messageId}`);
    return result;
  } catch (error) {
    console.error(`[SMTP] ❌ Failed to send email to ${to}:`, error?.message || error);
    throw error;
  }
}

// ─── Domain Helpers ──────────────────────────────────────────────────────
// Each helper renders its HTML from utils/emailTemplates.js, then sends it.
// Call signatures unchanged from before, so call sites elsewhere in the
// app don't need to change.

export const sendVerificationCodeEmail = (email, name, code, minutes = 15) =>
  sendEmail({
    to: email,
    subject: "Verify Your UNICORE Account",
    html: verificationCodeEmail(name, code, minutes),
    text: `Your verification code is: ${code}. It expires in ${minutes} minutes.`,
  });

export const sendPasswordResetEmail = (email, name, code) =>
  sendEmail({
    to: email,
    subject: "Password Reset Request",
    html: passwordResetCodeEmail(name, code),
    text: `Your password reset code is: ${code}. It expires in 15 minutes.`,
  });

export const sendWelcomeEmail = (email, name) =>
  sendEmail({
    to: email,
    subject: "Welcome to UNICORE",
    html: welcomeEmail(name),
    text: `Welcome to UNICORE, ${name}! Your account is active and ready to use.`,
  });

export const sendReservationCreatedEmail = (email, name, seat, date, start, end) =>
  sendEmail({
    to: email,
    subject: "Reservation Confirmed",
    html: reservationCreatedEmail(name, seat, date, start, end),
    text: `Seat ${seat} reserved for ${date}, ${start} - ${end}.`,
  });

export const sendReservation10minEmail = (email, name, seat, endTime, minutesLeft = 10) =>
  sendEmail({
    to: email,
    subject: `${minutesLeft} Minutes Left`,
    html: reservationReminderEmail(name, seat, endTime, minutesLeft),
    text: `Seat ${seat} will be released in ${minutesLeft} minutes.`,
  });

export const sendReservationStartWarningEmail = (email, name, seat, startTime) =>
  sendEmail({
    to: email,
    subject: "Check In Now — Reservation Started",
    html: reservationStartWarningEmail(name, seat, startTime),
    text: `Seat ${seat} reservation started. Check in within 5 minutes to avoid cancellation.`,
  });

export const sendReservationAutoCancelledEmail = (email, name, seat, sessionTime) =>
  sendEmail({
    to: email,
    subject: "Reservation Cancelled — No Show",
    html: reservationAutoCancelledEmail(name, seat, sessionTime),
    text: `Seat ${seat} reservation (${sessionTime}) was cancelled due to no-show.`,
  });

export const sendBookBorrowedEmail = (email, name, title, due) =>
  sendEmail({
    to: email,
    subject: "Book Borrowed Successfully",
    html: bookBorrowedEmail(name, title, due),
    text: `Book: ${title}. Due date: ${due}.`,
  });

export const sendBookReturnReminderEmail = (email, name, title, days, due) =>
  sendEmail({
    to: email,
    subject: "Book Return Reminder",
    html: bookReturnReminderEmail(name, title, days, due),
    text: `Book: ${title} is due in ${days} days (${due}).`,
  });

export const sendBookDueReachedEmail = (email, name, title, due) =>
  sendEmail({
    to: email,
    subject: "Book Overdue",
    html: bookDueReachedEmail(name, title, due),
    text: `Book: ${title} was due on ${due}. Please return it immediately.`,
  });

export default {
  sendEmail,
  verifySmtpConnection,
  sendVerificationCodeEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
  sendReservationCreatedEmail,
  sendReservation10minEmail,
  sendReservationStartWarningEmail,
  sendReservationAutoCancelledEmail,
  sendBookBorrowedEmail,
  sendBookReturnReminderEmail,
  sendBookDueReachedEmail,
};
