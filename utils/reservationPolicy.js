const positiveInteger = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const ARRIVAL_REMINDER_MINUTES = positiveInteger(process.env.RESERVATION_ARRIVAL_REMINDER_MINUTES, 5);
export const LATE_WARNING_MINUTES = positiveInteger(process.env.RESERVATION_LATE_WARNING_MINUTES, 10);
export const NO_SHOW_MINUTES = Math.max(
  LATE_WARNING_MINUTES + 1,
  positiveInteger(process.env.RESERVATION_NO_SHOW_MINUTES, 15)
);
export const END_REMINDER_MINUTES = positiveInteger(process.env.RESERVATION_END_REMINDER_MINUTES, 10);
