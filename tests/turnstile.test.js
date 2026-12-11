import { describe, expect, it, vi, beforeEach } from 'vitest';

describe('turnstile middleware', () => {
  beforeEach(() => {
    vi.resetModules();
    global.fetch = vi.fn();
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.NODE_ENV;
    delete process.env.TURNSTILE_BYPASS;
    delete process.env.TURNSTILE_DEV_BYPASS;
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.RENDER;
    delete process.env.VERCEL;
    delete process.env.WEBSITE_SITE_NAME;
    delete process.env.WEBSITE_INSTANCE_ID;
  });

  it('sends the frontend turnstileToken field and configured secret to Siteverify', async () => {
    process.env.TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA';

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');

    const next = vi.fn();
    const req = {
      body: { turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });

    await verifyTurnstile(req, {}, next);

    expect(next).toHaveBeenCalledWith();
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(new URLSearchParams(options.body).get('secret'))
      .toBe('1x0000000000000000000000000000000AA');
    expect(new URLSearchParams(options.body).get('response'))
      .toBe('XXXX.DUMMY.TOKEN.XXXX');
  });

  it('accepts the legacy cfTurnstileResponse field', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'secret';

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');

    const next = vi.fn();
    const req = {
      body: { cfTurnstileResponse: 'abc123' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });

    await verifyTurnstile(req, {}, next);

    expect(next).toHaveBeenCalledWith();
  });

  it('rejects a missing token even if a local bypass flag is set', async () => {
    process.env.TURNSTILE_BYPASS = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'secret';

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');
    const next = vi.fn();

    await verifyTurnstile({ body: {}, headers: {}, ip: '127.0.0.1', socket: {} }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      message: 'Cloudflare Turnstile verification token is missing.',
    }));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("accepts the explicit bypass only for a local development request", async () => {
    process.env.NODE_ENV = "development";
    process.env.TURNSTILE_DEV_BYPASS = "true";
    process.env.ALLOWED_ORIGINS = "http://localhost:5173";

    const { verifyTurnstile } = await import("../middleware/turnstile.middleware.js");
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: "dev-bypass" },
      headers: { host: "localhost:8080", origin: "http://localhost:5173" },
      hostname: "localhost",
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    }, {}, next);

    expect(next).toHaveBeenCalledWith();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["production mode", { NODE_ENV: "production" }, "localhost", "http://localhost:5173"],
    ["deployed hostname", { NODE_ENV: "development" }, "www.unicores.tech", "https://www.unicores.tech"],
    ["remote origin", { NODE_ENV: "development" }, "localhost", "https://www.unicores.tech"],
    ["Azure deployment", { NODE_ENV: "development", WEBSITE_SITE_NAME: "unicore-api" }, "localhost", "http://localhost:5173"],
  ])("rejects the local bypass for %s", async (_label, env, hostname, origin) => {
    Object.assign(process.env, env, { TURNSTILE_DEV_BYPASS: "true" });
    process.env.ALLOWED_ORIGINS = "http://localhost:5173";

    const { verifyTurnstile } = await import("../middleware/turnstile.middleware.js");
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: "dev-bypass" },
      headers: { host: hostname, origin },
      hostname,
      ip: "127.0.0.1",
      socket: {},
    }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      message: "Cloudflare Turnstile verification token is missing.",
    }));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("rejects the local bypass when the backend request is not loopback", async () => {
    process.env.NODE_ENV = "development";
    process.env.TURNSTILE_DEV_BYPASS = "true";
    process.env.ALLOWED_ORIGINS = "http://localhost:5173";

    const { verifyTurnstile } = await import("../middleware/turnstile.middleware.js");
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: "dev-bypass" },
      headers: { host: "localhost:8080", origin: "http://localhost:5173" },
      hostname: "localhost",
      ip: "192.168.1.20",
      socket: { remoteAddress: "192.168.1.20" },
    }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      message: "Cloudflare Turnstile verification token is missing.",
    }));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["missing origin", undefined, "http://localhost:5173"],
    ["unconfigured local origin", "http://localhost:3000", "http://localhost:5173"],
    ["unconfigured remote origin", "https://attacker.example", "http://localhost:5173"],
  ])("rejects the local bypass for %s", async (_label, origin, allowedOrigins) => {
    process.env.NODE_ENV = "development";
    process.env.TURNSTILE_DEV_BYPASS = "true";
    process.env.ALLOWED_ORIGINS = allowedOrigins;

    const { verifyTurnstile } = await import("../middleware/turnstile.middleware.js");
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: "dev-bypass" },
      headers: { host: "localhost:8080", ...(origin ? { origin } : {}) },
      hostname: "localhost",
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      message: "Cloudflare Turnstile verification token is missing.",
    }));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('refuses to skip verification when the secret is missing in development', async () => {
    process.env.NODE_ENV = 'development';
    process.env.TURNSTILE_BYPASS = 'true';

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: 'abc123' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 503,
      message: 'Human verification is not configured on this server.',
    }));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejects Cloudflare test secrets in Azure production even if NODE_ENV is development', async () => {
    process.env.NODE_ENV = 'development';
    process.env.WEBSITE_SITE_NAME = 'unicore-api';
    process.env.TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA';

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');
    const next = vi.fn();

    await verifyTurnstile({ body: {}, headers: {}, ip: '127.0.0.1', socket: {} }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 503,
      message: 'Human verification is not configured correctly for this environment.',
    }));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejects an invalid Turnstile token', async () => {
    process.env.NODE_ENV = 'production';
    process.env.TURNSTILE_DEV_BYPASS = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'secret';
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] }),
    });

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: 'invalid-token' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      message: 'Human verification failed. Please try again.',
    }));
  });

  it('fails safely when Cloudflare Siteverify returns an unsuccessful HTTP response', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'secret';
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ success: true }),
    });

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: 'test-token' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 503,
      message: 'Turnstile verification service unavailable.',
    }));
  });

  it('rejects Cloudflare test secrets in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.TURNSTILE_SECRET_KEY = '3x0000000000000000000000000000000AA';

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 503,
      message: 'Human verification is not configured correctly for this environment.',
    }));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("still verifies Turnstile in production even when the bypass setting is enabled", async () => {
    process.env.NODE_ENV = "production";
    process.env.TURNSTILE_DEV_BYPASS = "true";
    process.env.TURNSTILE_SECRET_KEY = "production-secret";
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, hostname: "www.unicores.tech" }),
    });

    const { verifyTurnstile } = await import("../middleware/turnstile.middleware.js");
    const next = vi.fn();

    await verifyTurnstile({
      body: { turnstileToken: "valid-production-token" },
      headers: { host: "apii.unicores.tech", origin: "https://www.unicores.tech" },
      hostname: "apii.unicores.tech",
      ip: "127.0.0.1",
      socket: {},
    }, {}, next);

    expect(next).toHaveBeenCalledWith();
    expect(global.fetch).toHaveBeenCalledOnce();
    expect(new URLSearchParams(global.fetch.mock.calls[0][1].body).get("response"))
      .toBe("valid-production-token");
  });
});
