/** Seat numbers reserved for female students only (shown as "Girls" on the seat map). */
export const GIRLS_ONLY_SEAT_NUMBERS = [1, 2, 3, 4, 5];

export const isGirlsOnlySeatNumber = (seatNumber) =>
  GIRLS_ONLY_SEAT_NUMBERS.includes(Number(seatNumber));
