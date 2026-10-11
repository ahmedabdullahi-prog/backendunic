import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('auth cookie configuration', () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.NODE_ENV;
    delete process.env.COOKIE_SECURE;
    delete process.env.COOKIE_SAMESITE;
    delete process.env.COOKIE_DOMAIN;
    delete process.env.RENDER;
  });

  it('uses secure cross-site cookies in production', async () => {
    process.env.NODE_ENV = 'production';
    const { setAuthCookies } = await import('../utils/cookies.js');

    const res = {
      cookie: vi.fn(),
      clearCookie: vi.fn(),
    };

    setAuthCookies(res, 'access-token', 'refresh-token');

    const refreshCookieCall = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    expect(refreshCookieCall).toBeDefined();

    const [, , options] = refreshCookieCall;
    expect(options.httpOnly).toBe(true);
    expect(options.secure).toBe(true);
    expect(options.sameSite).toBe('none');
    expect(options.path).toBe('/');
  });

  it('uses the shared production domain by default in production', async () => {
    process.env.NODE_ENV = 'production';
process.env.SERVER_URL = 'https://api.unicores.tech';
    const { setAuthCookies } = await import('../utils/cookies.js');

    const res = {
      cookie: vi.fn(),
      clearCookie: vi.fn(),
    };

    setAuthCookies(res, 'access-token', 'refresh-token');

    const refreshCookieCall = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    const [, , options] = refreshCookieCall;
expect(options.domain).toBe('.unicores.tech');  });

  it('uses the .tech cookie domain when the production API uses that domain', async () => {
    process.env.NODE_ENV = 'production';
    process.env.SERVER_URL = 'https://api.unicores.tech';

    const { setAuthCookies } = await import('../utils/cookies.js');
    const res = { cookie: vi.fn(), clearCookie: vi.fn() };

    setAuthCookies(res, 'access-token', 'refresh-token');

    const refreshCookieCall = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    expect(refreshCookieCall[2].domain).toBe('.unicores.tech');
  });

  it('does not apply a production cookie domain to localhost requests', async () => {
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_DOMAIN = '.unicores.tech';

    const { setAuthCookies } = await import('../utils/cookies.js');
    const res = { cookie: vi.fn(), clearCookie: vi.fn() };

    setAuthCookies(res, 'access-token', 'refresh-token', {
      headers: { host: 'localhost:3000' },
    });

    const refreshCookieCall = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    expect(refreshCookieCall[2]).not.toHaveProperty('domain');
    expect(refreshCookieCall[2].secure).toBe(false);
    expect(refreshCookieCall[2].sameSite).toBe('lax');
  });

  it('keeps localhost cookies host-only and lax even if cross-site overrides are set', async () => {
    process.env.NODE_ENV = 'development';
    process.env.COOKIE_DOMAIN = '.unicores.tech';
    process.env.COOKIE_SECURE = 'true';
    process.env.COOKIE_SAMESITE = 'none';

    const { setAuthCookies, clearAuthCookies } = await import('../utils/cookies.js');
    const res = { cookie: vi.fn(), clearCookie: vi.fn() };
    const req = { headers: { host: 'localhost:8080' } };

    setAuthCookies(res, 'access-token', 'refresh-token', req);
    clearAuthCookies(res, req);

    for (const [, , options] of res.cookie.mock.calls) {
      expect(options.domain).toBeUndefined();
      expect(options.secure).toBe(false);
      expect(options.sameSite).toBe('lax');
    }
    for (const [, options] of res.clearCookie.mock.calls) {
      expect(options.domain).toBeUndefined();
      expect(options.secure).toBe(false);
      expect(options.sameSite).toBe('lax');
    }
  });

  it('uses the .tech cookie domain when the production API uses that domain', async () => {
    process.env.NODE_ENV = 'production';
    process.env.SERVER_URL = 'https://api.unicores.tech';

    const { setAuthCookies } = await import('../utils/cookies.js');
    const res = { cookie: vi.fn(), clearCookie: vi.fn() };

    setAuthCookies(res, 'access-token', 'refresh-token');

    const refreshCookieCall = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    expect(refreshCookieCall[2].domain).toBe('.unicores.tech');
  });

  it('does not apply a production cookie domain to localhost requests', async () => {
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_DOMAIN = '.unicores.tech';

    const { setAuthCookies } = await import('../utils/cookies.js');
    const res = { cookie: vi.fn(), clearCookie: vi.fn() };

    setAuthCookies(res, 'access-token', 'refresh-token', {
      headers: { host: 'localhost:3000' },
    });

    const refreshCookieCall = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    expect(refreshCookieCall[2]).not.toHaveProperty('domain');
    expect(refreshCookieCall[2].secure).toBe(false);
    expect(refreshCookieCall[2].sameSite).toBe('lax');
  });

  it('sets both accessToken and refreshToken cookies for the browser session', async () => {
    process.env.NODE_ENV = 'production';
    const { setAuthCookies } = await import('../utils/cookies.js');

    const res = {
      cookie: vi.fn(),
      clearCookie: vi.fn(),
    };

    setAuthCookies(res, 'access-token', 'refresh-token');

    const cookieNames = res.cookie.mock.calls.map(([name]) => name);
    expect(cookieNames).toContain('accessToken');
    expect(cookieNames).toContain('refreshToken');
  });

  it('clears cookies using the configured domain and path', async () => {
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_DOMAIN = '.unicores.site';

    const { clearAuthCookies } = await import('../utils/cookies.js');

    const res = {
      cookie: vi.fn(),
      clearCookie: vi.fn(),
    };

    clearAuthCookies(res);

    expect(res.clearCookie).toHaveBeenCalledWith('accessToken', expect.objectContaining({ domain: '.unicores.site', path: '/' }));
    expect(res.clearCookie).toHaveBeenCalledWith('refreshToken', expect.objectContaining({ domain: '.unicores.site', path: '/' }));
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });
});
