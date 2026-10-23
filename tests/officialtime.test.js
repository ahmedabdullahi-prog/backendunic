import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSlotTime,
  getOfficialNow,
  isBookingWindowOpen,
  officialDateRange,
  officialMinutesOfDay,
  officialTimeOnDay,
  officialTodayRange,
  OFFICIAL_TIME_ZONE,
} from "../utils/officialtime.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("official Somalia time", () => {
  it("evaluates the booking window in Africa/Mogadishu, not the host timezone", () => {
    expect(officialMinutesOfDay(new Date("2026-10-10T13:59:00.000Z"))).toBe(16 * 60 + 59);
    expect(isBookingWindowOpen(new Date("2026-10-10T13:59:00.000Z"))).toBe(true);
    expect(isBookingWindowOpen(new Date("2026-10-10T14:00:00.000Z"))).toBe(false);
  });

  it("creates slot instants at the Somalia opening time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-10T09:00:00.000Z"));

    expect(createSlotTime(0).toISOString()).toBe("2026-10-10T04:00:00.000Z");
    expect(createSlotTime(19).toISOString()).toBe("2026-10-10T13:30:00.000Z");
    expect(getOfficialNow().getTime()).toBe(Date.now());
    expect(OFFICIAL_TIME_ZONE).toBe("Africa/Mogadishu");
  });

  it("creates slots for a selected official calendar date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-10T00:00:00.000Z"));

    expect(createSlotTime(0, "2026-10-11").toISOString()).toBe("2026-10-11T04:00:00.000Z");
    expect(createSlotTime(19, "2026-10-11").toISOString()).toBe("2026-10-11T13:30:00.000Z");
  });

  it("uses half-open official-day ranges and rejects invalid dates", () => {
    const range = officialDateRange("2026-10-11");
    expect(range.start.toISOString()).toBe("2026-10-10T21:00:00.000Z");
    expect(range.end.toISOString()).toBe("2026-10-11T21:00:00.000Z");
    expect(() => officialDateRange("2026-02-30")).toThrow("Invalid reservation date.");
    expect(() => createSlotTime(0, "not-a-date")).toThrow("Invalid reservation date.");
  });

  it("calculates the official day and time boundaries in Somalia", () => {
    const input = new Date("2026-10-10T22:00:00.000Z");
    const range = officialTodayRange(input);

    expect(range.start.toISOString()).toBe("2026-10-10T21:00:00.000Z");
    expect(range.end.toISOString()).toBe("2026-10-11T21:00:00.000Z");
    expect(officialTimeOnDay(input, 7).toISOString()).toBe("2026-10-11T04:00:00.000Z");
  });
});
