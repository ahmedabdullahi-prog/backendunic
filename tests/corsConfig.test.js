import { describe, expect, it, vi } from "vitest";
import { createCorsOptions, resolveAllowedOrigins } from "../utils/corsConfig.js";

describe("resolveAllowedOrigins", () => {
  it("allows the configured Vite development origin", () => {
    expect(resolveAllowedOrigins({ NODE_ENV: "development" }))
      .toEqual(["http://localhost:5173"]);
  });

  it("uses the explicit local allowlist when configured", () => {
    expect(resolveAllowedOrigins({
      NODE_ENV: "development",
      ALLOWED_ORIGINS: "http://localhost:5173",
    })).toEqual(["http://localhost:5173"]);
  });

  it("does not allow other local or production origins by default in development", () => {
    const origins = resolveAllowedOrigins({ NODE_ENV: "development" });

    expect(origins).not.toContain("http://127.0.0.1:5173");
    expect(origins).not.toContain("http://localhost:5174");
    expect(origins).not.toContain("https://unicores.tech");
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

  it("allows credentialed requests only from the configured origin", () => {
    const options = createCorsOptions({
      NODE_ENV: "development",
      ALLOWED_ORIGINS: "http://localhost:5173",
    });
    const originCallback = vi.fn();

    expect(options.credentials).toBe(true);
    options.origin("http://localhost:5173", originCallback);
    expect(originCallback).toHaveBeenCalledWith(null, true);

    options.origin("http://127.0.0.1:5173", originCallback);
    expect(originCallback).toHaveBeenLastCalledWith(null, false);

    options.origin(undefined, originCallback);
    expect(originCallback).toHaveBeenLastCalledWith(null, true);
  });

  it("keeps production credentialed CORS limited to production origins", () => {
    const options = createCorsOptions({
      NODE_ENV: "production",
      ALLOWED_ORIGINS: "http://localhost:5173",
    });
    const originCallback = vi.fn();

    expect(options.credentials).toBe(true);
    options.origin("http://localhost:5173", originCallback);
    expect(originCallback).toHaveBeenCalledWith(null, false);

    options.origin("https://www.unicores.tech", originCallback);
    expect(originCallback).toHaveBeenLastCalledWith(null, true);
  });

  it("allows the chat idempotency header used for safe message retries", () => {
    const options = createCorsOptions({ NODE_ENV: "production" });

    expect(options.allowedHeaders).toContain("Idempotency-Key");
  });

  it("allows the SEB request hash header observed in Windows SEB preflight", () => {
    const options = createCorsOptions({ NODE_ENV: "development" });

    expect(options.allowedHeaders).toContain("X-SafeExamBrowser-RequestHash");
    expect(options.allowedHeaders).toContain("X-SafeExamBrowser-ConfigKeyHash");
  });
});
