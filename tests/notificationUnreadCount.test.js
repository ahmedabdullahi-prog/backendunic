import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  countForUser: vi.fn(),
}));

vi.mock("../model/Notification.js", () => ({ default: {} }));
vi.mock("../model/NotificationDelivery.js", () => ({ default: {} }));
vi.mock("../model/User.js", () => ({ default: {} }));
vi.mock("../services/notificationService.js", () => ({
  createNotification: vi.fn(),
  countForUser: mocks.countForUser,
}));
vi.mock("../socket/socketEmitter.js", () => ({ getIO: vi.fn() }));

const { getUnreadCount } = await import("../controller/NotificationController.js");

const response = () => ({
  status: vi.fn(function status(code) {
    this.statusCode = code;
    return this;
  }),
  json: vi.fn(function json(body) {
    this.body = body;
    return this;
  }),
});

describe("GET /notifications/unread-count", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the authenticated user's unread count, including zero", async () => {
    mocks.countForUser.mockResolvedValue(0);
    const res = response();

    await getUnreadCount({ user: { _id: "student-a" } }, res);

    expect(mocks.countForUser).toHaveBeenCalledWith("student-a");
    expect(res.body).toEqual({ count: 0 });
    expect(res.status).not.toHaveBeenCalled();
  });

  it("keeps counts scoped to each authenticated user", async () => {
    mocks.countForUser.mockImplementation(async (userId) => userId === "student-a" ? 3 : 1);
    const first = response();
    const second = response();

    await getUnreadCount({ user: { _id: "student-a" } }, first);
    await getUnreadCount({ user: { _id: "student-b" } }, second);

    expect(first.body).toEqual({ count: 3 });
    expect(second.body).toEqual({ count: 1 });
    expect(mocks.countForUser.mock.calls).toEqual([["student-a"], ["student-b"]]);
  });

  it("returns an explicit server failure when count lookup fails", async () => {
    mocks.countForUser.mockRejectedValue(new Error("database unavailable"));
    const res = response();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await getUnreadCount({ user: { _id: "student-a" } }, res);

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ message: "Failed to fetch unread count" });
    expect(errorSpy).toHaveBeenCalledWith("getUnreadCount:", expect.any(Error));
    errorSpy.mockRestore();
  });
});
