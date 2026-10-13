import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  findById: vi.fn(),
}));

vi.mock("../services/token.service.js", () => ({
  tokenService: { verifyAccessToken: mocks.verifyAccessToken },
}));
vi.mock("../repositories/user.js", () => ({
  userRepository: { findById: mocks.findById },
}));

const { protect } = await import("../middleware/AuthMiddleware.js");

const runProtect = (req) =>
  new Promise((resolve) => {
    protect(req, {}, resolve);
  });

describe("protect middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAccessToken.mockReturnValue({ id: "user-1" });
    mocks.findById.mockResolvedValue({ _id: "user-1", status: "active", role: "student" });
  });

  it("uses a current bearer token instead of a stale access-token cookie", async () => {
    const req = {
      cookies: { accessToken: "expired-cookie-token" },
      headers: { authorization: "Bearer current-header-token" },
    };

    const error = await runProtect(req);

    expect(error).toBeUndefined();
    expect(mocks.verifyAccessToken).toHaveBeenCalledWith("current-header-token");
    expect(req.user.role).toBe("student");
  });

  it("continues to support cookie-based authentication", async () => {
    const req = {
      cookies: { accessToken: "cookie-token" },
      headers: {},
    };

    const error = await runProtect(req);

    expect(error).toBeUndefined();
    expect(mocks.verifyAccessToken).toHaveBeenCalledWith("cookie-token");
  });

  it("does not use a client claim to authorize an authenticated browser request", async () => {
    const req = { headers: { authorization: "Bearer current-header-token" } };
    mocks.verifyAccessToken.mockReturnValue({ id: "user-1", clientType: "arbitrary" });

    expect(await runProtect(req)).toBeUndefined();
    expect(req.user).toMatchObject({ _id: "user-1", role: "student" });
    expect(req).not.toHaveProperty("authClient");
  });

  it("returns 401 when neither a bearer token nor cookie is supplied", async () => {
    const req = { cookies: {}, headers: {} };

    const error = await runProtect(req);

    expect(error).toMatchObject({ statusCode: 401, message: "You are not logged in." });
    expect(mocks.verifyAccessToken).not.toHaveBeenCalled();
    expect(mocks.findById).not.toHaveBeenCalled();
  });

  it("returns 401 when the supplied access token has expired", async () => {
    mocks.verifyAccessToken.mockReturnValue(null);
    const req = {
      cookies: { accessToken: "expired-token" },
      headers: {},
    };

    const error = await runProtect(req);

    expect(error).toMatchObject({ statusCode: 401, message: "Access token expired." });
    expect(mocks.findById).not.toHaveBeenCalled();
  });
});
