import { describe, expect, it } from "vitest";
import {
  intervalsOverlap,
  isBlockingReservation,
  parseReservationInterval,
} from "../utils/reservationInterval.js";

describe("reservation interval rules", () => {
  it("allows adjacent 8–9 and 9–10 intervals", () => {
    const first = parseReservationInterval("2026-10-24", "08:00", "09:00");
    const next = parseReservationInterval("2026-10-24", "09:00", "10:00");
    expect(intervalsOverlap(first.start, first.end, next.start, next.end)).toBe(false);
  });

  it("detects a partial overlap using the half-open interval rule", () => {
    const request = parseReservationInterval("2026-10-24", "08:00", "09:00");
    const existing = parseReservationInterval("2026-10-24", "08:30", "09:30");
    expect(intervalsOverlap(existing.start, existing.end, request.start, request.end)).toBe(true);
  });

  it("does not conflict across different official calendar dates", () => {
    const first = parseReservationInterval("2026-10-24", "08:00", "09:00");
    const nextDay = parseReservationInterval("2026-10-25", "08:00", "09:00");
    expect(intervalsOverlap(first.start, first.end, nextDay.start, nextDay.end)).toBe(false);
  });

  it.each(["completed", "cancelled", "no_show", "expired"])(
    "does not let %s history block a future interval",
    (status) => {
      expect(isBlockingReservation({
        status,
        startTime: new Date("2026-10-24T05:00:00.000Z"),
        endTime: new Date("2026-10-24T06:00:00.000Z"),
      }, new Date("2026-10-23T00:00:00.000Z"))).toBe(false);
    }
  );

  it("ignores a pending reservation after its no-show deadline", () => {
    expect(isBlockingReservation({
      status: "pending",
      startTime: new Date("2026-10-23T06:00:00.000Z"),
      endTime: new Date("2026-10-23T07:00:00.000Z"),
    }, new Date("2026-10-23T06:16:00.000Z"), 15)).toBe(false);
  });

  it("does not let an already-ended active reservation block a future slot", () => {
    expect(isBlockingReservation({
      status: "active",
      startTime: new Date("2026-10-23T04:00:00.000Z"),
      endTime: new Date("2026-10-23T05:00:00.000Z"),
    }, new Date("2026-10-23T05:00:00.000Z"))).toBe(false);
  });

  it("rejects intervals outside operating hours or off the 30-minute grid", () => {
    expect(() => parseReservationInterval("2026-10-24", "06:30", "07:30")).toThrow();
    expect(() => parseReservationInterval("2026-10-24", "16:30", "17:30")).toThrow();
    expect(() => parseReservationInterval("2026-10-24", "08:15", "09:15")).toThrow();
  });
});
