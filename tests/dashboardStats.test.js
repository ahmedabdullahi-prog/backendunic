import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  borrow: { countDocuments: vi.fn() },
  reservation: { countDocuments: vi.fn() },
  activityLog: {
    updateOne: vi.fn(),
    aggregate: vi.fn(),
    countDocuments: vi.fn(),
  },
  bookView: { findOneAndUpdate: vi.fn() },
  countForUser: vi.fn(),
}));

vi.mock("../model/Borrow.js", () => ({ default: mocks.borrow }));
vi.mock("../model/Reservation.js", () => ({ default: mocks.reservation }));
vi.mock("../model/ActivityLog.js", () => ({ default: mocks.activityLog }));
vi.mock("../model/BookView.js", () => ({ default: mocks.bookView }));
vi.mock("../model/Book.js", () => ({ default: {} }));
vi.mock("../services/notificationService.js", () => ({
  countForUser: mocks.countForUser,
}));

const { getDashboardStats, logBookView } = await import("../controller/dashboardcontroller.js");
const { getUserStreakAndGoal, logActivity, getOfficialDateString } = await import("../services/activityLogService.js");

const createRes = () => ({
  statusCode: 200,
  status: vi.fn(function status(code) {
    this.statusCode = code;
    return this;
  }),
  json: vi.fn(function json(body) {
    this.body = body;
    return this;
  }),
});

describe("Dashboard Stats and Activity Log", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("activityLogService", () => {
    it("computes officialDate in Africa/Mogadishu correctly", () => {
      // 2026-10-21 22:00:00 UTC is 2026-10-22 01:00:00 Africa/Mogadishu (UTC+3)
      const date = new Date("2026-10-21T22:00:00.000Z");
      expect(getOfficialDateString(date)).toBe("2026-10-22");
    });

    it("logs activity idempotently using upsert", async () => {
      mocks.activityLog.updateOne.mockResolvedValue({ acknowledged: true });
      await logActivity("user123", "borrow", "borrow456");

      expect(mocks.activityLog.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({ user: "user123", type: "borrow", refId: "borrow456" }),
        expect.objectContaining({
          $setOnInsert: expect.objectContaining({
            user: "user123",
            type: "borrow",
            refId: "borrow456",
          }),
        }),
        { upsert: true }
      );
    });

    it("calculates consecutive streak and caps completedToday at dailyGoal", async () => {
      const today = getOfficialDateString();
      const d = new Date();
      // Yesterdays in Mogadishu
      const yesterday = new Date(d.getTime() - 24 * 60 * 60 * 1000);
      const yesterdayStr = getOfficialDateString(yesterday);

      mocks.activityLog.aggregate.mockResolvedValue([
        { _id: today },
        { _id: yesterdayStr },
      ]);
      mocks.activityLog.countDocuments.mockResolvedValue(5);

      const result = await getUserStreakAndGoal("user123");

      expect(result.streak).toBeGreaterThanOrEqual(2);
      expect(result.completedToday).toBe(3); // capped at DAILY_GOAL = 3
      expect(result.dailyGoal).toBe(3);
    });
  });

  describe("GET /api/dashboard/stats", () => {
    it("returns streak, completedToday, dailyGoal and real reservation count", async () => {
      mocks.borrow.countDocuments
        .mockResolvedValueOnce(2) // borrowedCount
        .mockResolvedValueOnce(1); // dueSoonCount
      mocks.countForUser.mockResolvedValue(4); // unreadCount
      mocks.reservation.countDocuments.mockResolvedValue(3); // reservationsCount
      mocks.activityLog.aggregate.mockResolvedValue([{ _id: getOfficialDateString() }]);
      mocks.activityLog.countDocuments.mockResolvedValue(2);

      const req = { user: { _id: "user123" } };
      const res = createRes();

      await getDashboardStats(req, res);

      expect(res.body).toEqual({
        borrowed: 2,
        reservations: 3,
        dueSoon: 1,
        unread: 4,
        streak: 1,
        completedToday: 2,
        dailyGoal: 3,
      });
    });
  });

  describe("POST /api/dashboard/log-view", () => {
    it("logs book view in both BookView and ActivityLog", async () => {
      mocks.bookView.findOneAndUpdate.mockResolvedValue({});
      mocks.activityLog.updateOne.mockResolvedValue({});

      const req = {
        user: { _id: "507f1f77bcf86cd799439011" },
        body: { bookId: "507f191e810c19729de860ea" },
      };
      const res = createRes();

      await logBookView(req, res);

      expect(res.body).toEqual({ success: true });
      expect(mocks.bookView.findOneAndUpdate).toHaveBeenCalled();
      expect(mocks.activityLog.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({ type: "book_view" }),
        expect.anything(),
        { upsert: true }
      );
    });
  });
});
