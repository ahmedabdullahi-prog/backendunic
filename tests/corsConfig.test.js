import { describe, expect, it } from "vitest";
import { resolveAllowedOrigins } from "../utils/corsConfig.js";

describe("resolveAllowedOrigins", () => {
  it("allows the configured Vite development origin", () => {
    expect(resolveAllowedOrigins({ NODE_ENV: "development" }))
      .toContain("http://localhost:5174");
  });

  it("keeps the production allowlist restricted to approved frontend origins", () => {
    expect(resolveAllowedOrigins({
      NODE_ENV: "production",
      ALLOWED_ORIGINS: "http://localhost:5174,https://evil.example",
    })).toEqual([
      "https://www.unicores.tech",
      "https://unicores.tech",
    ]);
  });

  it("recognizes Azure App Service as production even if NODE_ENV is not set", () => {
    expect(resolveAllowedOrigins({
      WEBSITE_SITE_NAME: "unicore-api-2026",
      ALLOWED_ORIGINS: "http://localhost:5174,https://evil.example",
    })).toEqual([
      "https://www.unicores.tech",
      "https://unicores.tech",
    ]);
  });

  it("rejects unapproved origins in development too", () => {
    expect(resolveAllowedOrigins({ NODE_ENV: "development" }))
      .not.toContain("https://evil.example");
  });
});
