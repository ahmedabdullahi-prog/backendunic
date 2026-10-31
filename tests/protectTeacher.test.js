import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  findOne: vi.fn(),
}));

vi.mock("jsonwebtoken", () => ({
  default: { verify: mocks.verify },
}));
vi.mock("../model/Teacher.js", () => ({
  default: { findOne: mocks.findOne },
}));

const { protectTeacher } = await import("../middleware/ProtectTeacher.js");

function invoke(req) {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
  const next = vi.fn();
  return protectTeacher(req, res, next).then(() => ({ res, next }));
}

describe("protectTeacher authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verify.mockReturnValue({ id: "user-1" });
    mocks.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: "teacher-1",
        userId: "user-1",
        status: "active",
      }),
    });
  });

  it("accepts the shared accessToken cookie used by teacher exam routes", async () => {
    const req = {
      headers: { host: "www.unicores.tech" },
      cookies: { accessToken: "valid-access-cookie" },
      method: "GET",
      originalUrl: "/api/v1/exams/teacher",
    };

    const { next } = await invoke(req);

    expect(mocks.verify.mock.calls[0][0]).toBe("valid-access-cookie");
    expect(req.user).toMatchObject({ _id: "teacher-1", userId: "user-1" });
    expect(next).toHaveBeenCalledOnce();
  });

  it("accepts the shared accessToken cookie for teacher exam creation", async () => {
    const req = {
      headers: { host: "www.unicores.tech" },
      cookies: { accessToken: "valid-access-cookie" },
      method: "POST",
      originalUrl: "/api/v1/exams/teacher",
    };

    const { next } = await invoke(req);

    expect(mocks.verify.mock.calls[0][0]).toBe("valid-access-cookie");
    expect(next).toHaveBeenCalledOnce();
  });

  it("accepts a bearer access token", async () => {
    const req = {
      headers: { authorization: "Bearer header-access-token" },
      cookies: {},
      method: "POST",
      originalUrl: "/api/v1/exams",
    };

    const { next } = await invoke(req);

    expect(mocks.verify.mock.calls[0][0]).toBe("header-access-token");
    expect(next).toHaveBeenCalledOnce();
  });

  it("rejects requests without an access cookie or bearer token", async () => {
    const req = {
      headers: { host: "www.unicores.tech" },
      cookies: {},
      method: "GET",
      originalUrl: "/api/v1/exams",
    };

    const { res, next } = await invoke(req);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ message: "Not authorized, no token" });
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
});
