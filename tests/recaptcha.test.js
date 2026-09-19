import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const axiosPostMock = vi.fn();

vi.mock("axios", () => ({
    default: {
        post: axiosPostMock,
    },
}));

const { verifyRecaptcha } = await import("../services/auth.service.js");

describe("verifyRecaptcha", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env.NODE_ENV = "development";
        process.env.RECAPTCHA_SECRET_KEY = "test-secret";
    });

    afterEach(() => {
        delete process.env.NODE_ENV;
        delete process.env.RECAPTCHA_SECRET_KEY;
    });

    it("allows development signups when Google siteverify times out", async () => {
        axiosPostMock.mockRejectedValueOnce({ code: "ETIMEDOUT", message: "timeout" });

        await expect(verifyRecaptcha("token")).resolves.toBe(true);
    });
});
