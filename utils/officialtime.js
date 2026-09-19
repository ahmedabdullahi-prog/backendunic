// utils/officialtime.js
// Demo-friendly time helpers using plain JavaScript Date

const OPEN_HOUR = 7;
const CLOSE_HOUR = 17;
const SLOT_MINUTES = 30;

export const getOfficialNow = () => {
  // For demo: just use server's current Date
  return new Date();
};

export const officialMinutesOfDay = (dt = getOfficialNow()) => {
  return dt.getHours() * 60 + dt.getMinutes();
};

export const officialTodayRange = (dt = getOfficialNow()) => {
  const start = new Date(dt);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
};

export const createSlotTime = (slotIndex) => {
  const now = new Date();
  const base = new Date(now);
  base.setHours(OPEN_HOUR, 0, 0, 0);

  const slotMs = slotIndex * SLOT_MINUTES * 60 * 1000;
  return new Date(base.getTime() + slotMs);
};

export const isBookingWindowOpen = (dt = getOfficialNow()) => {
  const mins = dt.getHours() * 60 + dt.getMinutes();
  return mins >= OPEN_HOUR * 60 && mins < CLOSE_HOUR * 60;
};

export const officialTimeOnDay = (jsDate, hour, minute = 0) => {
  const result = new Date(jsDate);
  result.setHours(hour, minute, 0, 0);
  return result;
};
