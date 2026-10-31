import { afterEach, describe, expect, it, vi } from "vitest";
import { logAuthDiagnostic } from "../utils/authDiagnostics.js";

describe("authentication diagnostics", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("records credential presence and safe reasons without logging credential values", () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    logAuthDiagnostic({
      req: {
        method: "GET",
        originalUrl: `/api/v1/exams/student/${"a".repeat(43)}/start?token=${"b".repeat(43)}`,
        headers: {
          authorization: `Bearer ${"c".repeat(64)}`,
          host: "www.unicores.tech",
          origin: "https://www.unicores.tech",
        },
        cookies: {
          accessToken: "access-secret",
          refreshToken: "refresh-secret",
        },
      },
      middleware: "protect",
      outcome: "rejected",
      reason: "ACCESS_TOKEN_REJECTED",
    });

    const record = log.mock.calls[0][1];
    expect(record).toMatchObject({
      method: "GET",
      route: "/api/v1/exams/student/[redacted]/start",
      origin: "https://www.unicores.tech",
      host: "www.unicores.tech",
      accessTokenCookiePresent: true,
      refreshTokenCookiePresent: true,
      authorizationHeaderPresent: true,
      reason: "ACCESS_TOKEN_REJECTED",
    });
    expect(JSON.stringify(record)).not.toContain("access-secret");
    expect(JSON.stringify(record)).not.toContain("refresh-secret");
    expect(JSON.stringify(record)).not.toContain("c".repeat(64));
    expect(JSON.stringify(record)).not.toContain("b".repeat(43));
  });
});
