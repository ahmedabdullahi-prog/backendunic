import { describe, expect, it } from "vitest";

describe("deprecated reCAPTCHA auth helper", () => {
    it("is not exported; auth routes require Turnstile Siteverify instead", async () => {
        const authModule = await import("../services/auth.service.js");
        expect(authModule.verifyRecaptcha).toBeUndefined();
        expect(authModule.authService.verifyRecaptcha).toBeUndefined();
    });
});
