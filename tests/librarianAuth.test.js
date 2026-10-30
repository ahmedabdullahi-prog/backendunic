import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  librarian: { findOne: vi.fn() },
  user: { findOne: vi.fn(), findById: vi.fn() },
  refreshToken: { create: vi.fn() },
  comparePassword: vi.fn(),
  permissions: vi.fn(),
  accessToken: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("../model/Librarian.js", () => ({ default: mocks.librarian }));
vi.mock("../model/User.js", () => ({ default: mocks.user }));
vi.mock("../model/RefreshToken.js", () => ({ default: { create: mocks.refreshToken.create } }));
vi.mock("../repositories/user.js", () => ({ userRepository: { save: (user) => user.save() } }));
vi.mock("../services/password.service.js", () => ({
  passwordService: { comparePassword: mocks.comparePassword },
}));
vi.mock("../middleware/Rbac.js", () => ({ getCachedPermissions: mocks.permissions }));
vi.mock("../services/token.service.js", () => ({
  tokenService: {
    generateAccessToken: mocks.accessToken,
    generateRefreshToken: mocks.refresh,
  },
}));
vi.mock("../services/verification.service.js", () => ({
  verificationService: { sendVerificationOTP: vi.fn() },
}));
vi.mock("../socket/socketEmitter.js", () => ({ getSocketEmitter: vi.fn() }));
vi.mock("../services/emailService.js", () => ({ sendEmail: vi.fn() }));

const { authService } = await import("../services/auth.service.js");

const chain = (value) => ({
  select: vi.fn(function select() { return this; }),
  lean: vi.fn(async () => value),
  then: (resolve) => Promise.resolve(value).then(resolve),
});

const createUser = (status = "active") => ({
  _id: "auth-user-id",
  name: "Amina Hassan",
  fullName: "Amina Hassan",
  email: "amina@example.test",
  username: "amina.lib",
  role: "librarian",
  status,
  provider: "local",
  emailVerified: false,
  password: "password-hash",
  save: vi.fn().mockResolvedValue(undefined),
});

describe("librarian authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.comparePassword.mockResolvedValue(true);
    mocks.permissions.mockResolvedValue(["book.view"]);
    mocks.accessToken.mockReturnValue("access-token");
    mocks.refresh.mockReturnValue("refresh-token");
    mocks.refreshToken.create.mockResolvedValue({});
  });

  it("authenticates a librarian by University Librarian ID without student verification", async () => {
    const librarian = {
      user: "auth-user-id",
      librarianId: "UL-001",
      username: "amina.lib",
      email: "amina@example.test",
      status: "active",
    };
    const user = createUser();
    mocks.librarian.findOne.mockReturnValue(chain(librarian));
    mocks.user.findById.mockReturnValue(chain(user));

    const result = await authService.login({
      email: "ul-001",
      password: "temporary-password",
    });

    expect(mocks.librarian.findOne).toHaveBeenCalledWith(expect.objectContaining({
      $or: expect.arrayContaining([{ librarianId: { $in: ["UL-001"] } }]),
    }));
    expect(mocks.comparePassword).toHaveBeenCalledWith("temporary-password", "password-hash");
    expect(result.user).toMatchObject({ role: "librarian", librarianId: "UL-001" });
    expect(result).toMatchObject({ accessToken: "access-token", refreshToken: "refresh-token" });
    expect(user.save).toHaveBeenCalled();
  });

  it("rejects inactive librarian identities even when their linked auth user is active", async () => {
    const librarian = {
      user: "auth-user-id",
      librarianId: "UL-002",
      status: "inactive",
    };
    mocks.librarian.findOne.mockReturnValue(chain(librarian));
    mocks.user.findById.mockReturnValue(chain(createUser()));

    await expect(authService.login({
      email: "UL-002",
      password: "temporary-password",
    })).rejects.toMatchObject({ statusCode: 403, message: expect.stringContaining("inactive") });
    expect(mocks.accessToken).not.toHaveBeenCalled();
  });

  it("authenticates using either spaced or compact librarian IDs", async () => {
    const librarian = {
      user: "auth-user-id",
      librarianId: "L1",
      username: "amina.lib",
      email: "amina@example.test",
      status: "active",
    };
    const user = createUser();
    mocks.librarian.findOne.mockReturnValue(chain(librarian));
    mocks.user.findById.mockReturnValue(chain(user));

    await authService.login({ email: "L 1", password: "temporary-password" });

    expect(mocks.librarian.findOne).toHaveBeenCalledWith(expect.objectContaining({
      $or: expect.arrayContaining([{ librarianId: { $in: ["L 1", "L1"] } }]),
    }));
  });
});
