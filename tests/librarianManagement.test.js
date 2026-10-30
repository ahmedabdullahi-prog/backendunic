import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  librarian: { exists: vi.fn(), create: vi.fn(), findOne: vi.fn(), find: vi.fn(), countDocuments: vi.fn() },
  user: { exists: vi.fn(), create: vi.fn(), findById: vi.fn(), findByIdAndDelete: vi.fn() },
  audit: { create: vi.fn() },
  refreshToken: { deleteMany: vi.fn() },
  registry: { find: vi.fn(), countDocuments: vi.fn() },
  validateStrength: vi.fn(),
}));

vi.mock("../model/Librarian.js", () => ({ default: mocks.librarian }));
vi.mock("../model/User.js", () => ({ default: mocks.user }));
vi.mock("../model/AuditLog.js", () => ({ default: mocks.audit }));
vi.mock("../model/RefreshToken.js", () => ({ default: mocks.refreshToken }));
vi.mock("../model/Registry.js", () => ({ default: mocks.registry }));
vi.mock("../services/password.service.js", () => ({
  passwordService: { validateStrength: mocks.validateStrength },
}));

const { librarianService } = await import("../services/librarianService.js");

describe("independent librarian account management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.librarian.exists.mockResolvedValue(false);
    mocks.user.exists.mockResolvedValue(false);
    mocks.user.create.mockResolvedValue({ _id: "auth-user-1" });
    mocks.librarian.create.mockImplementation(async (profile) => ({
      ...profile,
      _id: "librarian-profile-1",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    }));
    mocks.audit.create.mockResolvedValue({});
    mocks.validateStrength.mockReturnValue(true);
  });

  it("creates a dedicated librarian profile and normal login user without student linkage", async () => {
    const result = await librarianService.create({
      librarianId: "ul-001",
      fullName: "Amina Hassan",
      email: "AMINA@example.test",
      username: "Amina.Lib",
      phone: "555-0100",
      password: "StrongPassword1!",
    }, "admin-user");

    expect(mocks.user.create).toHaveBeenCalledWith(expect.objectContaining({
      name: "Amina Hassan",
      email: "amina@example.test",
      username: "amina.lib",
      role: "librarian",
      status: "active",
      emailVerified: true,
    }));
    expect(mocks.user.create.mock.calls[0][0]).not.toHaveProperty("universityId");
    expect(mocks.user.create.mock.calls[0][0]).not.toHaveProperty("registryId");
    expect(mocks.librarian.create).toHaveBeenCalledWith(expect.objectContaining({
      librarianId: "UL-001",
      fullName: "Amina Hassan",
      email: "amina@example.test",
      user: "auth-user-1",
      createdBy: "admin-user",
    }));
    expect(result).toMatchObject({
      librarianId: "UL-001",
      fullName: "Amina Hassan",
      username: "amina.lib",
      userId: "auth-user-1",
    });
    expect(result).not.toHaveProperty("password");
    expect(mocks.audit.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: "auth-user-1",
      performedBy: "admin-user",
      action: "librarian_account_created",
    }));
  });

  it("rejects duplicate University Librarian IDs and weak passwords", async () => {
    mocks.librarian.exists.mockResolvedValue(true);
    await expect(librarianService.create({
      librarianId: "UL-001",
      fullName: "Amina Hassan",
      email: "amina@example.test",
      username: "amina.lib",
      password: "StrongPassword1!",
    }, "admin-user")).rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.user.create).not.toHaveBeenCalled();

    mocks.librarian.exists.mockResolvedValue(false);
    mocks.validateStrength.mockReturnValue(false);
    await expect(librarianService.create({
      librarianId: "UL-002",
      fullName: "Amina Hassan",
      email: "amina@example.test",
      username: "amina.lib",
      password: "weak",
    }, "admin-user")).rejects.toMatchObject({ statusCode: 400 });
  });

  it("accepts the requested two-character librarian ID format", async () => {
    const result = await librarianService.create({
      librarianId: "l1",
      fullName: "Test Librarian",
      email: "test.librarian@example.test",
      username: "test.librarian",
      password: "StrongPassword1!",
    }, "admin-user");

    expect(result.librarianId).toBe("L 1");
    expect(mocks.librarian.create).toHaveBeenCalledWith(expect.objectContaining({
      librarianId: "L 1",
    }));
  });
});
