import { describe, expect, it, vi, beforeEach } from 'vitest';

describe('turnstile middleware', () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.NODE_ENV;
  });

  it('accepts the frontend turnstileToken field', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'secret';

    const { verifyTurnstile } = await import('../middleware/turnstile.middleware.js');

    const next = vi.fn();
    const req = {
      body: { turnstileToken: 'abc123' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    };

    global.fetch = vi.fn().mockResolvedValue({
      json: async () => ({ success: true }),
    });

    await verifyTurnstile(req, {}, next);

    expect(next).toHaveBeenCalledWith();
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
      json: async () => ({ success: true }),
    });

    await verifyTurnstile(req, {}, next);

    expect(next).toHaveBeenCalledWith();
  });
});
