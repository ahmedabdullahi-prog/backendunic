import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { findById: vi.fn() },
  registry: { findOne: vi.fn() },
  getCachedPermissions: vi.fn(),
}));

vi.mock("../model/User.js", () => ({ default: mocks.user }));
vi.mock("../model/Registry.js", () => ({ default: mocks.registry }));
vi.mock("../middleware/Rbac.js", () => ({ getCachedPermissions: mocks.getCachedPermissions }));

const { authService } = await import("../services/auth.service.js");

const query = (value) => {
  const chain = {
    select: vi.fn(() => chain),
    lean: vi.fn(async () => value),
  };
  return chain;
};

describe("authenticated profile university verification", () => {
  afterEach(() => vi.clearAllMocks());

  it.each([
    [{ isUniversityVerified: true, universityId: "UNI-100" }, true],
    [{ isUniversityVerified: false, universityVerified: true, universityId: "UNI-101" }, true],
    [{ isUniversityVerified: false, universityId: null }, false],
    [{ universityId: "UNI-102" }, null],
  ])("preserves verification evidence from profile fields %o", async (fields, expected) => {
    const user = {
      _id: "507f1f77bcf86cd799439011",
      name: "Amina Hassan",
      email: "amina@example.test",
      role: "student",
      ...fields,
    };
    mocks.user.findById.mockReturnValue(query(user));
    mocks.registry.findOne.mockReturnValue(query(null));
    mocks.getCachedPermissions.mockResolvedValue([]);

    const profile = await authService.me(String(user._id));

    expect(profile.isUniversityVerified).toBe(expected);
    expect(profile.universityId).toBe(fields.universityId);
    expect(mocks.user.findById.mock.results[0].value.select)
      .toHaveBeenCalledWith(expect.stringContaining("universityVerified"));
    expect(mocks.user.findById.mock.results[0].value.select.mock.calls[0][0])
      .not.toContain("refreshTokens");
  });
});
