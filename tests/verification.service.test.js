import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const { findByEmail, findById, findOne, save, sendEmail } = vi.hoisted(() => ({
  findByEmail: vi.fn(),
  findById: vi.fn(),
  findOne: vi.fn(),
  save: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("../repositories/user.js", () => ({
  userRepository: {
    findByEmail,
    save,
  },
}));

vi.mock("../model/User.js", () => ({
  default: {
    findById,
    findOne,
  },
}));

vi.mock("../model/VerificationToken.js", () => ({
  default: {
    deleteMany: vi.fn().mockResolvedValue({}),
    create: vi.fn().mockResolvedValue({}),
    findOne: vi.fn(),
    deleteOne: vi.fn(),
  },
}));

vi.mock("../services/emailService.js", () => ({
  sendEmail,
  sendVerificationCodeEmail: sendEmail,
  sendWelcomeEmail: vi.fn(),
}));

import { verificationService } from "../services/verification.service.js";

describe("verificationService.sendVerificationOTP", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmail.mockRejectedValue(new Error("SMTP unavailable"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs a fallback OTP when email delivery fails", async () => {
    const user = {
      _id: "user-1",
      email: "demo@example.com",
      name: "Demo User",
      emailVerified: false,
      isVerified: false,
    };

    findByEmail.mockResolvedValue(user);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => { });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => { });

    await expect(verificationService.sendVerificationOTP("user-1", "demo@example.com")).resolves.toBeUndefined();

    expect(findByEmail).toHaveBeenCalledWith("demo@example.com");
    expect(warnSpy).toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });

  it("sends a structured verification email with HTML and text content", async () => {
    const user = {
      _id: "user-1",
      email: "demo@example.com",
      name: "Demo User",
      emailVerified: false,
      isVerified: false,
    };

    findByEmail.mockResolvedValue(user);
    sendEmail.mockResolvedValue({ messageId: "test-message-id" });

    await verificationService.sendVerificationOTP("user-1", "demo@example.com");

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "demo@example.com",
        subject: "Verify Your UNICORE Account",
        html: expect.stringContaining("Verification Code"),
        text: expect.stringContaining("verification code"),
      })
    );
  });

  it("stores a hashed verification code on the user record for later validation", async () => {
    const user = {
      _id: "user-1",
      email: "demo@example.com",
      name: "Demo User",
      emailVerified: false,
      isVerified: false,
      save: vi.fn().mockResolvedValue(true),
    };

    findByEmail.mockResolvedValue(user);
    findById.mockResolvedValue(user);
    sendEmail.mockResolvedValue({ messageId: "test-message-id" });

    await verificationService.sendVerificationOTP("user-1", "demo@example.com");

    expect(user.save).toHaveBeenCalled();
    expect(user.verificationOTP).toBeTruthy();
    expect(user.verificationOTPExpires).toBeInstanceOf(Date);
  });
});
