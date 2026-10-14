import { describe, expect, it } from "vitest";
import express from "express";
import rateLimit from "express-rate-limit";
import { getRateLimitIpKey, normalizeClientIp } from "../utils/rateLimitIp.js";

const openApp = async (trustProxy) => {
  const app = express();
  app.set("trust proxy", trustProxy);
  app.use(rateLimit({
    windowMs: 60_000,
    limit: 1,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: getRateLimitIpKey,
  }));
  app.get("/", (req, res) => res.json({ ip: req.ip, key: getRateLimitIpKey(req) }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  return {
    server,
    get: (forwardedFor) => fetch(`http://127.0.0.1:${port}/`, {
      headers: forwardedFor ? { "X-Forwarded-For": forwardedFor } : {},
    }),
  };
};

describe("rate-limit client IP normalization", () => {
  it("accepts IPv4 values with a port and groups by the address", () => {
    expect(normalizeClientIp("192.145.168.73:37787")).toBe("192.145.168.73");
    expect(normalizeClientIp("192.145.168.73:65536")).toBeNull();
  });

  it("accepts native and bracketed IPv6 addresses", () => {
    expect(normalizeClientIp("2001:db8::1")).toBe("2001:db8::1");
    expect(normalizeClientIp("[2001:db8::1]:443")).toBe("2001:db8::1");
  });

  it("rejects malformed addresses and falls back to the socket address", () => {
    expect(normalizeClientIp("not-an-ip")).toBeNull();
    expect(getRateLimitIpKey({
      ip: "not-an-ip",
      socket: { remoteAddress: "192.0.2.8" },
    })).toContain("192.0.2.8");
  });

  it("uses the forwarded client address only when the proxy hop is trusted", async () => {
    const trusted = await openApp(1);
    const untrusted = await openApp(false);
    try {
      const trustedFirst = await trusted.get("198.51.100.10:4000");
      const trustedSecond = await trusted.get("198.51.100.11:5000");
      expect(trustedFirst.status).toBe(200);
      expect(trustedSecond.status).toBe(200);

      const untrustedFirst = await untrusted.get("198.51.100.10:4000");
      const untrustedSecond = await untrusted.get("198.51.100.11:5000");
      expect(untrustedFirst.status).toBe(200);
      expect(untrustedSecond.status).toBe(429);
    } finally {
      await Promise.all([
        new Promise((resolve) => trusted.server.close(resolve)),
        new Promise((resolve) => untrusted.server.close(resolve)),
      ]);
    }
  });
});
