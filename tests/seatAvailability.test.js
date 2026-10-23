import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  seats: { find: vi.fn() },
  reservations: { find: vi.fn(), countDocuments: vi.fn() },
}));

vi.mock("../model/Seat.js", () => ({ default: mocks.seats }));
vi.mock("../model/Reservation.js", () => ({ default: mocks.reservations }));

const { getSeatAvailabilityService } = await import("../services/reservation.service.js");

describe("date-based seat availability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-10T00:00:00.000Z"));
    vi.clearAllMocks();
  });

  afterEach(() => vi.useRealTimers());

  it("returns selected-interval conflicts and explicit availability counts from actual seats", async () => {
    const seats = [{ _id: "seat-1", seatNumber: "A1", zone: "general" }];
    const reservations = [{
      seat: "seat-1",
      startTime: new Date("2026-10-11T04:00:00.000Z"),
      endTime: new Date("2026-10-11T05:00:00.000Z"),
      status: "pending",
    }, {
      seat: "seat-1",
      startTime: new Date("2026-10-11T05:00:00.000Z"),
      endTime: new Date("2026-10-11T05:30:00.000Z"),
      status: "active",
    }];
    mocks.seats.find.mockReturnValue({
      sort: () => ({ lean: async () => seats }),
    });
    const selected = { lean: async () => reservations };
    const query = { select: vi.fn(() => selected) };
    mocks.reservations.find.mockReturnValue(query);
    mocks.reservations.countDocuments.mockResolvedValue(3);

    const result = await getSeatAvailabilityService("2026-10-11", "08:00", "09:00");

    expect(mocks.seats.find).toHaveBeenCalledWith({ isActive: true });
    expect(mocks.reservations.find).toHaveBeenCalledWith({
      seat: { $in: ["seat-1"] },
      status: { $in: ["pending", "active"] },
      startTime: { $lt: new Date("2026-10-11T21:00:00.000Z") },
      endTime: { $gt: new Date("2026-10-10T21:00:00.000Z") },
    });
    expect(query.select).toHaveBeenCalledWith("seat startTime endTime status");
    expect(result.seats).toEqual([{
      ...seats[0],
      reservations,
      isAvailable: false,
      conflictingReservations: 1,
    }]);
    expect(result.counts).toEqual({
      total: 1,
      available: 0,
      reserved: 1,
      activeReservations: 1,
      pendingReservations: 0,
      historicalReservations: 3,
    });
    expect(result.seats[0].reservations[0]).not.toHaveProperty("user");
  });

  it("does not let a booking at 7–8 block the adjacent 8–9 interval", async () => {
    const seats = [{ _id: "seat-1", seatNumber: "A1", zone: "general" }];
    const reservations = [{
      seat: "seat-1",
      startTime: new Date("2026-10-11T04:00:00.000Z"),
      endTime: new Date("2026-10-11T05:00:00.000Z"),
      status: "pending",
    }];
    mocks.seats.find.mockReturnValue({ sort: () => ({ lean: async () => seats }) });
    mocks.reservations.find.mockReturnValue({ select: () => ({ lean: async () => reservations }) });
    mocks.reservations.countDocuments.mockResolvedValue(0);

    const result = await getSeatAvailabilityService("2026-10-11", "08:00", "09:00");
    expect(result.seats[0].isAvailable).toBe(true);
    expect(result.counts).toMatchObject({ total: 1, available: 1, reserved: 0 });
  });
});
