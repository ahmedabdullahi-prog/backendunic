import { DateTime } from "luxon";
import { OFFICIAL_TIME_ZONE } from "./officialtime.js";

const OPEN_MINUTES = 7 * 60;
const CLOSE_MINUTES = 17 * 60;
const SLOT_MINUTES = 30;
const MAX_DURATION_MINUTES = 120;

export const parseReservationInterval = (date, startTime, endTime) => {
  const day = DateTime.fromISO(String(date), { zone: OFFICIAL_TIME_ZONE });
  if (!day.isValid || day.toISODate() !== String(date)) {
    throw new Error("Invalid reservation date.");
  }
  if (!/^\d{2}:\d{2}$/.test(String(startTime)) || !/^\d{2}:\d{2}$/.test(String(endTime))) {
    throw new Error("Start and end times must use HH:mm format.");
  }

  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [endHour, endMinute] = endTime.split(":").map(Number);
  const startMinutes = startHour * 60 + startMinute;
  const endMinutes = endHour * 60 + endMinute;
  const duration = endMinutes - startMinutes;

  if (
    startMinutes < OPEN_MINUTES ||
    endMinutes > CLOSE_MINUTES ||
    duration < SLOT_MINUTES ||
    duration > MAX_DURATION_MINUTES ||
    startMinutes % SLOT_MINUTES !== 0 ||
    endMinutes % SLOT_MINUTES !== 0
  ) {
    throw new Error("Reservation must be in 30-minute intervals between 7:00 AM and 5:00 PM, up to 2 hours.");
  }

  const start = day.startOf("day").plus({ minutes: startMinutes });
  const end = day.startOf("day").plus({ minutes: endMinutes });
  if (!start.isValid || !end.isValid || end <= start) {
    throw new Error("Invalid reservation time interval.");
  }
  return { date: day.toISODate(), start: start.toJSDate(), end: end.toJSDate() };
};

export const isBlockingReservation = (reservation, now = new Date(), noShowMinutes = 15) => {
  const start = new Date(reservation.startTime);
  const end = new Date(reservation.endTime);
  if (end <= now) return false;
  if (reservation.status === "active") return true;
  if (reservation.status !== "pending") return false;
  return start.getTime() + noShowMinutes * 60_000 > now.getTime();
};

export const intervalsOverlap = (existingStart, existingEnd, requestedStart, requestedEnd) =>
  new Date(existingStart) < new Date(requestedEnd) &&
  new Date(existingEnd) > new Date(requestedStart);
