import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tokenCreate: vi.fn(),
  tokenDeleteMany: vi.fn(),
  tokenDeleteOne: vi.fn(),
  tokenFindOne: vi.fn(),
  tokenUpdateOne: vi.fn(),
  userFindOne: vi.fn(),
  refreshDeleteMany: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
}));

vi.mock("../model/PasswordResetToken.js", () => ({
  default: {
    create: mocks.tokenCreate,
    deleteMany: mocks.tokenDeleteMany,
    deleteOne: mocks.tokenDeleteOne,
    findOne: mocks.tokenFindOne,
    updateOne: mocks.tokenUpdateOne,
  },
}));

vi.mock("../model/User.js", () => ({
  default: { findOne: mocks.userFindOne },
}));

vi.mock("../model/RefreshToken.js", () => ({
  default: { deleteMany: mocks.refreshDeleteMany },
}));

vi.mock("../services/emailService.js", () => ({
  sendPasswordResetEmail: mocks.sendPasswordResetEmail,
}));

import { passwordService } from "../services/password.service.js";

const strongPassword = "NewStrong9!";

const makeUser = async (email = "user@example.com") => ({
  _id: "user-id",
  email,
  name: "Test User",
  provider: "local",
  password: await bcrypt.hash("OldStrong9!", 4),
  save: vi.fn(async function save() {
    this.password = await bcrypt.hash(this.password, 4);
  }),
});

const makeToken = async (code = "654321", overrides = {}) => ({
  _id: "token-id",
  tokenHash: await bcrypt.hash(code, 4),
  expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  attempts: 0,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tokenCreate.mockResolvedValue({});
  mocks.tokenDeleteMany.mockResolvedValue({ deletedCount: 1 });
  mocks.tokenDeleteOne.mockResolvedValue({ deletedCount: 1 });
  mocks.tokenUpdateOne.mockResolvedValue({ modifiedCount: 1 });
  mocks.refreshDeleteMany.mockResolvedValue({ deletedCount: 1 });
  delete process.env.CLIENT_URL;
  delete process.env.FRONTEND_URL;
});

describe("password recovery", () => {
  it("stores only a hash and sends the real code with a link to the current code-entry page", async () => {
    mocks.userFindOne.mockResolvedValue(await makeUser());

    await passwordService.forgotPassword(" User@Example.com ");

    expect(mocks.tokenCreate).toHaveBeenCalledOnce();
    const storedToken = mocks.tokenCreate.mock.calls[0][0];
    expect(storedToken.email).toBe("user@example.com");
    expect(storedToken.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const [recipient, name, code, resetUrl] = mocks.sendPasswordResetEmail.mock.calls[0];
    expect(recipient).toBe("user@example.com");
    expect(name).toBe("Test User");
    expect(code).toMatch(/^\d{6}$/u);
    expect(storedToken.tokenHash).not.toBe(code);
    await expect(bcrypt.compare(code, storedToken.tokenHash)).resolves.toBe(true);
    expect(resetUrl).toBe(
      `http://localhost:5173/forgot-password#email=user%40example.com&code=${code}`
    );
    expect(new URL(resetUrl).search).toBe("");
  });

  it("returns the same non-enumerating result for an unknown account", async () => {
    mocks.userFindOne.mockResolvedValue(null);

    await expect(passwordService.forgotPassword("unknown@example.com"))
      .resolves.toEqual({ sent: false });
    expect(mocks.sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it("removes the newly created token if SMTP reports delivery skipped", async () => {
    mocks.userFindOne.mockResolvedValue(await makeUser());
    mocks.sendPasswordResetEmail.mockResolvedValue({ skipped: true });

    await expect(passwordService.forgotPassword("user@example.com"))
      .resolves.toEqual({ sent: false });
    expect(mocks.tokenDeleteMany).toHaveBeenLastCalledWith({ userId: "user-id" });
  });

  it("returns a generic result and removes the token when email delivery fails", async () => {
    mocks.userFindOne.mockResolvedValue(await makeUser());
    mocks.sendPasswordResetEmail.mockRejectedValue(new Error("SMTP test failure"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(passwordService.forgotPassword("user@example.com"))
      .resolves.toEqual({ sent: false });
    expect(mocks.tokenDeleteMany).toHaveBeenLastCalledWith({ userId: "user-id" });
    expect(errorSpy).toHaveBeenCalledWith("[forgotPassword] Email send failed (code: unknown).");
  });

  it("rejects weak passwords before looking up a user or consuming a code", async () => {
    await expect(passwordService.resetPassword("user@example.com", "654321", "weak"))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.userFindOne).not.toHaveBeenCalled();
    expect(mocks.tokenDeleteOne).not.toHaveBeenCalled();
  });

  it("increments the failed-code counter and locks the token after five attempts", async () => {
    const token = await makeToken();
    const user = await makeUser();
    mocks.userFindOne.mockResolvedValue(user);
    mocks.tokenFindOne.mockResolvedValue(token);
    mocks.tokenUpdateOne.mockImplementation(async () => {
      token.attempts += 1;
      return { modifiedCount: 1 };
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(passwordService.resetPassword("user@example.com", "111111", strongPassword))
        .rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(passwordService.resetPassword("user@example.com", "111111", strongPassword))
      .rejects.toMatchObject({ statusCode: 400 });

    expect(token.attempts).toBe(5);
    expect(mocks.tokenUpdateOne).toHaveBeenCalledTimes(5);
    expect(mocks.tokenDeleteOne).not.toHaveBeenCalled();
  });

  it("rejects and deletes expired reset codes", async () => {
    mocks.userFindOne.mockResolvedValue(await makeUser());
    mocks.tokenFindOne.mockResolvedValue(await makeToken("654321", {
      expiresAt: new Date(Date.now() - 1000),
    }));

    await expect(passwordService.resetPassword("user@example.com", "654321", strongPassword))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.tokenDeleteOne).toHaveBeenCalledWith({ _id: "token-id" });
  });

  it("hashes the new password, invalidates refresh tokens, and consumes the code once", async () => {
    const user = await makeUser();
    const token = await makeToken();
    mocks.userFindOne.mockResolvedValue(user);
    mocks.tokenFindOne.mockResolvedValue(token);
    mocks.tokenDeleteOne.mockResolvedValue({ deletedCount: 1 });

    await passwordService.resetPassword("user@example.com", "654321", strongPassword);

    expect(mocks.tokenDeleteOne).toHaveBeenCalledWith(expect.objectContaining({
      _id: "token-id",
      tokenHash: token.tokenHash,
      attempts: { $lt: 5 },
    }));
    expect(user.save).toHaveBeenCalledOnce();
    expect(user.password).not.toBe(strongPassword);
    await expect(passwordService.comparePassword("OldStrong9!", user.password)).resolves.toBe(false);
    await expect(passwordService.comparePassword(strongPassword, user.password)).resolves.toBe(true);
    expect(mocks.refreshDeleteMany).toHaveBeenCalledWith({ userId: "user-id" });
  });

  it("rejects a token when it has already been consumed", async () => {
    const user = await makeUser();
    mocks.userFindOne.mockResolvedValue(user);
    mocks.tokenFindOne.mockResolvedValue(await makeToken());
    mocks.tokenDeleteOne.mockResolvedValue({ deletedCount: 0 });

    await expect(passwordService.resetPassword("user@example.com", "654321", strongPassword))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(user.save).not.toHaveBeenCalled();
  });
});
