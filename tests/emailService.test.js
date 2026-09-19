import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();

vi.mock("@emailjs/nodejs", () => ({
  default: {
    init: vi.fn(),
    send: (...args) => sendMock(...args),
  },
}));

describe("emailService", () => {
  beforeEach(() => {
    vi.resetModules();
    sendMock.mockReset();
    process.env.EMAILJS_PUBLIC_KEY = "test_pub_key";
    process.env.EMAILJS_PRIVATE_KEY = "test_private_key";
    process.env.EMAILJS_SERVICE_ID = "service_test";
    process.env.EMAILJS_TEMPLATE_ID = "template_test";
  });

  afterEach(() => {
    delete process.env.EMAILJS_PUBLIC_KEY;
    delete process.env.EMAILJS_PRIVATE_KEY;
    delete process.env.EMAILJS_SERVICE_ID;
    delete process.env.EMAILJS_TEMPLATE_ID;
  });

  it("sends email via @emailjs/nodejs when configured", async () => {
    sendMock.mockResolvedValue({ status: 200, text: "OK" });

    const { sendVerificationCodeEmail } = await import("../services/emailService.js");
    const result = await sendVerificationCodeEmail(
      "student@example.com",
      "Ada",
      "123456",
      15
    );

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(
      "service_test",
      "template_test",
      expect.objectContaining({
        to_email: "student@example.com",
        subject: "Verify Email",
        user_name: "Ada",
        otp_code: "123456",
      })
    );

    expect(result).toEqual({ status: 200, text: "OK" });
  });
});
