import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  seat: { findOneAndUpdate: vi.fn() },
  reservation: { find: vi.fn(), findOne: vi.fn(), create: vi.fn() },
  registry: { findOne: vi.fn() },
  session: null,
}));

vi.mock("../model/Seat.js", () => ({ default: mocks.seat }));
vi.mock("../model/Reservation.js", () => ({ default: mocks.reservation }));
vi.mock("../model/Registry.js", () => ({ default: mocks.registry }));
vi.mock("../model/ReservationLog.js", () => ({
  default: { create: vi.fn() },
}));
vi.mock("../socket/socketEmitter.js", () => ({
  socketEmitter: { emitDashboardStatsUpdated: vi.fn() },
}));
vi.mock("./emailService.js", () => ({
  sendReservationCreatedEmail: vi.fn(),
}));
vi.mock("./notificationService.js", () => ({
  notifyReservationCreated: vi.fn().mockResolvedValue(undefined),
  notifyReservationCancelled: vi.fn(),
  notifyCheckinSuccess: vi.fn(),
  notifyReservationExtended: vi.fn(),
}));

const mongoose = (await import("mongoose")).default;
const {
  createReservationService,
  getTodayReservationsService,
} = await import("../services/reservation.service.js");

const makeQuery = (result) => ({
  select: vi.fn().mockReturnThis(),
  session: vi.fn().mockResolvedValue(result),
});

const setupReservationMocks = (seatZone = "general", gender = "female", role = "student") => {
  const session = {
    withTransaction: vi.fn(async (callback) => callback()),
    endSession: vi.fn(),
  };
  mocks.session = session;
  vi.spyOn(mongoose, "startSession").mockResolvedValue(session);
  mocks.seat.findOneAndUpdate.mockResolvedValue({ zone: seatZone });
  mocks.registry.findOne.mockReturnValue(makeQuery({ gender, role }));
  mocks.reservation.findOne.mockImplementation(() => makeQuery(null));
  const reservation = {
    _id: new mongoose.Types.ObjectId(),
    seat: { seatNumber: "A1" },
    populate: vi.fn().mockResolvedValue(undefined),
  };
  mocks.reservation.create.mockResolvedValue([reservation]);
  return { reservation, session };
};

const testUser = (role = "student") => ({
  _id: new mongoose.Types.ObjectId(),
  universityId: "UNISO-1",
  role,
  isUniversityVerified: true,
  isVerified: true,
});

const createRequest = () => ({
  seatId: new mongoose.Types.ObjectId().toString(),
  slotIndex: 0,
  durationSlots: 2,
});

const createPopulateQuery = (rows) => {
  const query = { populate: vi.fn() };
  query.populate.mockReturnValue(query);
  query.then = (resolve, reject) => Promise.resolve(rows).then(resolve, reject);
  return query;
};

describe("reservation creation guards", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-10T00:00:00.000Z"));
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("serializes writes on the seat within the reservation transaction", async () => {
    const { session } = setupReservationMocks();

    await createReservationService(testUser(), createRequest());

    expect(mocks.seat.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: true }),
      { $inc: { __v: 1 } },
      expect.objectContaining({ session, returnDocument: "after" })
    );
    expect(mocks.reservation.create).toHaveBeenCalledTimes(1);
    expect(session.withTransaction).toHaveBeenCalledTimes(1);
  });

  it("rejects an existing overlapping reservation for the seat", async () => {
    setupReservationMocks();
    mocks.reservation.findOne
      .mockReturnValueOnce(makeQuery(null))
      .mockReturnValueOnce(makeQuery({ _id: new mongoose.Types.ObjectId() }));

    await expect(createReservationService(testUser(), createRequest())).rejects.toThrow(
      "Slot already booked"
    );
    expect(mocks.reservation.create).not.toHaveBeenCalled();
  });

  it("rejects non-female and non-student accounts from girls-only seats server-side", async () => {
    setupReservationMocks("girls_only", "male", "student");

    await expect(createReservationService(testUser(), createRequest())).rejects.toMatchObject({
      message: "Girls-only seats are restricted to female university students.",
      statusCode: 403,
    });
    expect(mocks.registry.findOne).toHaveBeenCalledWith({ universityId: "UNISO-1" });
    expect(mocks.reservation.create).not.toHaveBeenCalled();

    vi.restoreAllMocks();
    vi.clearAllMocks();
    setupReservationMocks("girls_only", "female", "teacher");

    await expect(createReservationService(testUser(), createRequest())).rejects.toMatchObject({
      message: "Girls-only seats are restricted to female university students.",
      statusCode: 403,
    });
    expect(mocks.reservation.create).not.toHaveBeenCalled();
  });

  it("allows a verified female student to reserve a girls-only seat", async () => {
    setupReservationMocks("girls_only", "female", "student");

    await createReservationService(testUser(), createRequest());

    expect(mocks.reservation.create).toHaveBeenCalledTimes(1);
  });

  it("preserves the existing admin bypass for girls-only seats", async () => {
    setupReservationMocks("girls_only");

    await createReservationService(testUser("admin"), createRequest());

    expect(mocks.registry.findOne).not.toHaveBeenCalled();
    expect(mocks.reservation.create).toHaveBeenCalledTimes(1);
  });

  it("does not expose user details in the verified seat-availability list", async () => {
    const query = createPopulateQuery([]);
    mocks.reservation.find.mockReturnValue(query);

    await getTodayReservationsService();

    expect(query.populate).toHaveBeenCalledTimes(1);
    expect(query.populate).toHaveBeenCalledWith("seat");
  });

  it("includes user details only when the caller has the all-reservations permission", async () => {
    const query = createPopulateQuery([]);
    mocks.reservation.find.mockReturnValue(query);

    await getTodayReservationsService({ includeUserDetails: true });

    expect(query.populate.mock.calls).toEqual([
      ["seat"],
      ["user", "name email"],
    ]);
  });
});
