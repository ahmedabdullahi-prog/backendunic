import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();

vi.mock("nodemailer", () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: (...args) => sendMock(...args),
    })),
  },
}));

describe("emailService", () => {
  beforeEach(() => {
    vi.resetModules();
    sendMock.mockReset();
    process.env.SMTP_HOST = "smtp.example.test";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "test@example.test";
    process.env.SMTP_PASS = "test-password";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
  });

  it("sends email through the configured SMTP transport", async () => {
    sendMock.mockResolvedValue({ messageId: "test-message-id" });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const { sendEmail } = await import("../services/emailService.js");
    const result = await sendEmail({
      to: "student@example.com",
      subject: "Verify Email",
      html: "<p>Verify your account</p>",
      text: "Verify your account",
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({
      to: "student@example.com",
      subject: "Verify Email",
      html: "<p>Verify your account</p>",
      text: "Verify your account",
      from: expect.objectContaining({ address: "test@example.test" }),
    }));

    expect(result).toEqual({ messageId: "test-message-id" });
    expect(logSpy).toHaveBeenCalledWith("[SMTP] Email sent. messageId: test-message-id");
    expect(logSpy.mock.calls.flat().join(" ")).not.toContain("student@example.com");
  });
});
