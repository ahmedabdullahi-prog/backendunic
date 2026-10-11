import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createTransport, sendMail } = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));

vi.mock("nodemailer", () => ({
  default: { createTransport },
}));

describe("password reset email", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    createTransport.mockReturnValue({ sendMail });
    sendMail.mockResolvedValue({ messageId: "test-message-id" });
    process.env.SMTP_HOST = "smtp.test.invalid";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "sender@example.test";
    process.env.SMTP_PASS = "not-a-real-password";
    delete process.env.EMAIL_FROM;
    delete process.env.SMTP_FROM;
  });

  afterEach(() => {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.EMAIL_FROM;
    delete process.env.SMTP_FROM;
  });

  it("sends a styled message, useful text fallback, reset link, and actual code", async () => {
    const { sendPasswordResetEmail } = await import("../services/emailService.js");
    const resetUrl = "http://localhost:5173/forgot-password#email=test%40example.test&code=654321";
    const code = "654321";

    await sendPasswordResetEmail("test@example.test", "Local Test", code, resetUrl);

    const message = sendMail.mock.calls[0][0];
    expect(message.subject).toBe("Reset your UniCORE password");
    expect(message.html).toContain(`href="${resetUrl.replaceAll("&", "&amp;")}"`);
    expect(message.html).toContain(code);
    expect(message.html).toContain("Expires in 15 minutes");
    expect(message.html).toContain("If you didn't request a password reset");
    expect(message.text).toContain(resetUrl);
    expect(message.text).toContain(code);
    expect(message.text).toContain("can only be used once");
  });

  it("uses SMTP_FROM when EMAIL_FROM is unset", async () => {
    process.env.SMTP_FROM = "local-sender@example.test";
    const { sendPasswordResetEmail } = await import("../services/emailService.js");

    await sendPasswordResetEmail("test@example.test", "Local Test", "654321", "http://localhost:5173/forgot-password");

    expect(sendMail.mock.calls[0][0].from).toEqual({
      name: "UNICORE",
      address: "local-sender@example.test",
    });
  });

  it("prefers EMAIL_FROM over the SMTP_FROM compatibility alias", async () => {
    process.env.EMAIL_FROM = "preferred@example.test";
    process.env.SMTP_FROM = "legacy@example.test";
    const { sendPasswordResetEmail } = await import("../services/emailService.js");

    await sendPasswordResetEmail("test@example.test", "Local Test", "654321", "http://localhost:5173/forgot-password");

    expect(sendMail.mock.calls[0][0].from.address).toBe("preferred@example.test");
  });
});
