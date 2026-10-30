import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { find: vi.fn(), findById: vi.fn(), countDocuments: vi.fn() },
  auditLog: { find: vi.fn(), create: vi.fn() },
  seat: {
    find: vi.fn(),
    countDocuments: vi.fn(),
    aggregate: vi.fn(),
    findByIdAndDelete: vi.fn(),
    findByIdAndUpdate: vi.fn(),
  },
  reservation: {
    find: vi.fn(),
    findById: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    countDocuments: vi.fn(),
    aggregate: vi.fn(),
    exists: vi.fn(),
  },
  registry: { find: vi.fn(), findOne: vi.fn() },
  reservationLog: { find: vi.fn(), create: vi.fn() },
  verifyQrTokenSignature: vi.fn(),
}));

vi.mock("../model/User.js", () => ({ default: mocks.user }));
vi.mock("../model/AuditLog.js", () => ({ default: mocks.auditLog }));
vi.mock("../model/Seat.js", () => ({ default: mocks.seat }));
vi.mock("../model/Reservation.js", () => ({ default: mocks.reservation }));
vi.mock("../model/Registry.js", () => ({ default: mocks.registry }));
vi.mock("../model/ReservationLog.js", () => ({ default: mocks.reservationLog }));
vi.mock("../services/reservation.service.js", () => ({
  verifyQrTokenSignature: mocks.verifyQrTokenSignature,
}));
vi.mock("../services/analyticsService.js", () => ({
  getReservationTrend: vi.fn(),
  getReservationStatusBreakdown: vi.fn(),
  getTopReservedBooks: vi.fn(),
  getPeakHoursData: vi.fn(),
  getZoneData: vi.fn(),
  getPendingSeatApprovals: vi.fn(),
  getExtendedDashboardStats: vi.fn(),
}));

const {
  getReservationById,
  getSeatTimeline,
  getUserById,
  listReservations,
  listSeats,
  listUsers,
  deleteSeat,
  adminCheckinReservation,
  adminCheckoutReservation,
  lookupReservationByQr,
} =
  await import("../services/adminService.js");

const query = (value) => {
  const chain = {
    select: vi.fn(() => chain),
    sort: vi.fn(() => chain),
    skip: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    populate: vi.fn(() => chain),
    lean: vi.fn(async () => value),
  };
  return chain;
};

describe("admin reservation and seat data", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-23T06:00:00.000Z"));
    vi.clearAllMocks();
    mocks.reservationLog.create.mockResolvedValue({});
  });

  afterEach(() => vi.useRealTimers());

  it("returns safe student profile fields and reservation history in details", async () => {
    const user = {
      _id: "507f1f77bcf86cd799439011",
      name: "Amina Hassan",
      fullName: null,
      email: "amina@example.test",
      universityId: null,
      department: null,
      avatar: null,
      password: "never-return-this",
    };
    const reservation = {
      _id: "507f1f77bcf86cd799439012",
      user,
      seat: { seatNumber: "06", zone: "general" },
      status: "completed",
      checkedInAt: new Date("2026-10-23T07:00:00.000Z"),
      createdAt: new Date("2026-10-23T06:30:00.000Z"),
    };
    mocks.reservation.findById.mockReturnValue(query(reservation));
    mocks.registry.findOne.mockReturnValue(query({
      universityId: "UNI-2040",
      fullName: "Amina Hassan",
      department: "Computer Science",
    }));
    mocks.reservationLog.find.mockReturnValue(query([{
      _id: "log-1",
      action: "checkin",
      createdAt: reservation.checkedInAt,
    }]));

    const result = await getReservationById("507f1f77bcf86cd799439012");

    expect(result.user).toMatchObject({
      name: "Amina Hassan",
      fullName: "Amina Hassan",
      email: "amina@example.test",
      universityId: "UNI-2040",
      department: "Computer Science",
    });
    expect(result.user).not.toHaveProperty("password");
    expect(result.history).toHaveLength(1);
    expect(mocks.reservation.findById.mock.results[0].value.select)
      .toHaveBeenCalledWith(expect.not.stringContaining("qrCode"));
  });

  it("searches reservation rows by the actual university ID, name, email, or seat and enriches registry IDs in batches", async () => {
    const studentId = "507f1f77bcf86cd799439011";
    const record = {
      _id: "507f1f77bcf86cd799439012",
      user: { _id: studentId, name: "Amina Hassan", email: "amina@example.test" },
      seat: { seatNumber: "06", zone: "general" },
      status: "active",
    };
    mocks.user.find.mockReturnValue(query([{ _id: studentId }]));
    mocks.seat.find.mockReturnValue(query([{ _id: "507f1f77bcf86cd799439013" }]));
    mocks.registry.find
      .mockReturnValueOnce(query([{ claimedBy: studentId }]))
      .mockReturnValueOnce(query([{ claimedBy: studentId, universityId: "UNI-2040", fullName: "Amina Hassan" }]));
    mocks.reservation.find.mockReturnValue(query([record]));
    mocks.reservation.countDocuments.mockResolvedValue(1);

    const result = await listReservations({ search: "UNI-2040", page: 1, limit: 20 });

    expect(mocks.user.find).toHaveBeenCalledWith(expect.objectContaining({
      $or: expect.arrayContaining([{ universityId: expect.any(RegExp) }]),
    }));
    expect(mocks.reservation.find.mock.calls[0][0].$or).toEqual(expect.arrayContaining([
      { user: { $in: [studentId] } },
      { seat: { $in: ["507f1f77bcf86cd799439013"] } },
    ]));
    expect(result.data[0].user.universityId).toBe("UNI-2040");
    expect(result.pagination).toMatchObject({ page: 1, limit: 20, total: 1 });
  });

  it("reports real seat history, valid today's bookings, and the next booking separately", async () => {
    const seatId = "507f1f77bcf86cd799439013";
    mocks.seat.find.mockReturnValue(query([{
      _id: seatId,
      seatNumber: "06",
      zone: "general",
      isActive: true,
    }]));
    mocks.seat.countDocuments.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    mocks.reservation.aggregate
      .mockResolvedValueOnce([{ _id: seatId, count: 4 }])
      .mockResolvedValueOnce([{ _id: seatId, count: 2 }]);
    mocks.reservation.find.mockReturnValue(query([{
      seat: seatId,
      startTime: new Date("2026-10-23T07:00:00.000Z"),
      endTime: new Date("2026-10-23T08:00:00.000Z"),
      status: "pending",
    }]));

    const result = await listSeats({ page: 1, limit: 20 });
    expect(result.data[0]).toMatchObject({
      historicalReservations: 4,
      todayReservations: 2,
      currentOrNextBooking: { status: "pending" },
    });
    expect(mocks.reservation.aggregate.mock.calls[0][0][0].$match.status.$in)
      .toEqual(["completed", "cancelled", "no_show"]);
    const todayStatuses = mocks.reservation.aggregate.mock.calls[1][0][0].$match.$or
      .map((condition) => condition.status);
    expect(todayStatuses).toEqual(["completed", "active", "pending"]);
    expect(todayStatuses).not.toContain("cancelled");
    expect(todayStatuses).not.toContain("no_show");
  });

  it("refuses to delete a seat that has reservation history", async () => {
    mocks.reservation.exists.mockResolvedValue(true);
    await expect(deleteSeat("507f1f77bcf86cd799439013"))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.seat.findByIdAndDelete).not.toHaveBeenCalled();
  });

  it("returns authorized seat timeline entries with student identity and local-day boundaries", async () => {
    mocks.reservation.find.mockReturnValue(query([]));
    await getSeatTimeline("507f1f77bcf86cd799439013", "2026-10-23");

    const [filter] = mocks.reservation.find.mock.calls[0];
    expect(filter.startTime.$gte).toEqual(new Date("2026-10-22T21:00:00.000Z"));
    expect(filter.startTime.$lt).toEqual(new Date("2026-10-23T21:00:00.000Z"));
    const timelineQuery = mocks.reservation.find.mock.results[0].value;
    expect(timelineQuery.select).toHaveBeenCalledWith(expect.stringContaining("checkedInAt"));
    expect(timelineQuery.populate).toHaveBeenCalledWith(
      "user",
      "fullName name email universityId avatar photo department",
    );
  });

  it("audits reservation check-in, checkout, and signed QR verification with the staff actor", async () => {
    const reservationId = "507f1f77bcf86cd799439012";
    const seatId = "507f1f77bcf86cd799439013";
    const userId = "507f1f77bcf86cd799439011";
    const checkedIn = {
      _id: reservationId,
      user: userId,
      seat: { _id: seatId },
      status: "active",
      startTime: new Date("2026-10-23T07:00:00.000Z"),
      endTime: new Date("2026-10-23T08:00:00.000Z"),
      populate: vi.fn(),
    };
    const checkedOut = { ...checkedIn, status: "completed" };
    mocks.reservation.findOneAndUpdate
      .mockReturnValueOnce({ populate: vi.fn().mockResolvedValue(checkedIn) })
      .mockReturnValueOnce({ populate: vi.fn().mockResolvedValue(checkedOut) });

    await adminCheckinReservation(reservationId, "librarian-1");
    await adminCheckoutReservation(reservationId, "librarian-1");
    expect(mocks.reservationLog.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      user: userId,
      reservation: reservationId,
      seat: seatId,
      action: "checkin",
      admin: "librarian-1",
    }));
    expect(mocks.reservationLog.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
      user: userId,
      reservation: reservationId,
      seat: seatId,
      action: "checkout",
      admin: "librarian-1",
    }));

    mocks.verifyQrTokenSignature.mockReturnValue(true);
    mocks.reservation.findOne.mockReturnValue(query({
      _id: reservationId,
      user: { _id: userId },
      seat: { _id: seatId },
      startTime: new Date("2026-10-23T07:00:00.000Z"),
      endTime: new Date("2026-10-23T08:00:00.000Z"),
      status: "pending",
    }));
    await lookupReservationByQr("signed-seat-token", "librarian-1");
    expect(mocks.reservationLog.create).toHaveBeenLastCalledWith(expect.objectContaining({
      user: userId,
      reservation: reservationId,
      seat: seatId,
      action: "qr_verify",
      admin: "librarian-1",
    }));
  });

  it("audits rejected seat QR verification attempts with the staff actor", async () => {
    mocks.verifyQrTokenSignature.mockReturnValue(false);

    await expect(lookupReservationByQr("invalid-seat-token", "librarian-2"))
      .rejects.toMatchObject({ statusCode: 400 });

    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      action: "reservation_qr_verification_failed",
      performedBy: "librarian-2",
      details: { result: "rejected" },
    }));
    expect(JSON.stringify(mocks.auditLog.create.mock.calls)).not.toContain("invalid-seat-token");
  });

  it("searches user fields together with filters and normalizes verification without inferring it from an ID", async () => {
    const userRows = [
      { _id: "1", name: "Amina", email: "amina@example.test", universityId: "UNI-201", role: "student", isUniversityVerified: true, password: "secret" },
      { _id: "2", name: "Legacy Verified", universityId: "UNI-202", role: "student", universityVerified: true },
      { _id: "3", name: "Not Verified", universityId: "UNI-203", role: "student", isUniversityVerified: false },
      { _id: "4", name: "No ID", role: "student", isUniversityVerified: false },
      { _id: "5", name: "Unknown", universityId: "UNI-205", role: "student" },
    ];
    mocks.user.find.mockReturnValue(query(userRows));
    mocks.user.countDocuments
      .mockResolvedValueOnce(userRows.length)
      .mockResolvedValueOnce(30)
      .mockResolvedValueOnce(9);

    const result = await listUsers({
      search: "  UNI-20  ",
      role: "student",
      accountStatus: "active",
      page: 0,
      limit: 1000,
    });

    const [filter] = mocks.user.find.mock.calls[0];
    expect(filter.$and).toEqual(expect.arrayContaining([
      { role: "student" },
      { $or: [{ status: "active" }, { accountStatus: "active" }] },
      expect.objectContaining({
        $or: expect.arrayContaining([
          { fullName: expect.any(RegExp) },
          { name: expect.any(RegExp) },
          { email: expect.any(RegExp) },
          { universityId: expect.any(RegExp) },
        ]),
      }),
    ]));
    expect(mocks.user.find.mock.results[0].value.select)
      .toHaveBeenCalledWith(expect.stringContaining("isUniversityVerified"));
    expect(result.data.map((user) => user.isUniversityVerified))
      .toEqual([true, true, false, false, null]);
    expect(result.data[0]).not.toHaveProperty("password");
    expect(result.pagination).toMatchObject({ page: 1, limit: 100, total: 5 });
  });

  it("filters university verification by explicit boolean evidence", async () => {
    mocks.user.find.mockReturnValue(query([]));
    await listUsers({ universityVerified: "true" });
    expect(mocks.user.find.mock.calls[0][0].$and).toContainEqual({
      $or: [{ isUniversityVerified: true }, { universityVerified: true }],
    });

    vi.clearAllMocks();
    mocks.user.find.mockReturnValue(query([]));
    await listUsers({ universityVerified: "false" });
    expect(mocks.user.find.mock.calls[0][0].$and).toContainEqual({
      $and: [
        { $or: [{ isUniversityVerified: false }, { universityVerified: false }] },
        { isUniversityVerified: { $ne: true }, universityVerified: { $ne: true } },
      ],
    });
  });

  it("returns the same verified state in admin profile details without private fields", async () => {
    mocks.user.findById.mockReturnValue(query({
      _id: "507f1f77bcf86cd799439011",
      name: "Amina Hassan",
      email: "amina@example.test",
      universityId: "UNI-100",
      isUniversityVerified: false,
      universityVerified: true,
      password: "secret",
      refreshTokens: ["private-token"],
      devices: [{ deviceId: "device-1", userAgent: "browser", lastActive: new Date() }],
    }));
    mocks.auditLog.find.mockReturnValue(query([]));
    mocks.reservation.countDocuments.mockResolvedValue(0);

    const result = await getUserById("507f1f77bcf86cd799439011");

    expect(result.user).toMatchObject({
      universityId: "UNI-100",
      isUniversityVerified: true,
      universityVerified: true,
    });
    expect(result.user).not.toHaveProperty("password");
    expect(result.user).not.toHaveProperty("refreshTokens");
    expect(result.user.devices[0]).not.toHaveProperty("privateKey");
  });
});
