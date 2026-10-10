// utils/officialtime.js
import { DateTime } from "luxon";

const OPEN_HOUR = 7;
const CLOSE_HOUR = 17;
const SLOT_MINUTES = 30;
export const OFFICIAL_TIME_ZONE = "Africa/Mogadishu";

export const getOfficialNow = () => {
  return new Date();
};

const toOfficialDateTime = (date) =>
  DateTime.fromJSDate(date instanceof Date ? date : new Date(date))
    .setZone(OFFICIAL_TIME_ZONE);

export const officialMinutesOfDay = (dt = getOfficialNow()) => {
  const official = toOfficialDateTime(dt);
  return official.hour * 60 + official.minute;
};

export const officialTodayRange = (dt = getOfficialNow()) => {
  const start = toOfficialDateTime(dt).startOf("day");
  return {
    start: start.toJSDate(),
    end: start.plus({ days: 1 }).toJSDate(),
  };
};

export const createSlotTime = (slotIndex) => {
  return DateTime.now()
    .setZone(OFFICIAL_TIME_ZONE)
    .startOf("day")
    .set({ hour: OPEN_HOUR, minute: 0, second: 0, millisecond: 0 })
    .plus({ minutes: slotIndex * SLOT_MINUTES })
    .toJSDate();
};

export const isBookingWindowOpen = (dt = getOfficialNow()) => {
  const mins = officialMinutesOfDay(dt);
  return mins >= OPEN_HOUR * 60 && mins < CLOSE_HOUR * 60;
};

export const officialTimeOnDay = (jsDate, hour, minute = 0) => {
  return toOfficialDateTime(jsDate)
    .set({ hour, minute, second: 0, millisecond: 0 })
    .toJSDate();
};
