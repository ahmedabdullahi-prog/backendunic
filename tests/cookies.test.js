import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('auth cookie configuration', () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.NODE_ENV;
    delete process.env.COOKIE_SECURE;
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
    process.env.SERVER_URL = 'https://api.unicores.site';

    const { setAuthCookies } = await import('../utils/cookies.js');

    const res = {
      cookie: vi.fn(),
      clearCookie: vi.fn(),
    };

    setAuthCookies(res, 'access-token', 'refresh-token');

    const refreshCookieCall = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    const [, , options] = refreshCookieCall;
    expect(options.domain).toBe('.unicores.site');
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

  it('clears both explicit-domain and host-only cookies', async () => {
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_DOMAIN = 'unicores.site';

    const { clearAuthCookies } = await import('../utils/cookies.js');

    const res = {
      cookie: vi.fn(),
      clearCookie: vi.fn(),
    };

    clearAuthCookies(res);

    expect(res.clearCookie).toHaveBeenCalledWith('accessToken', expect.objectContaining({ domain: 'unicores.site' }));
    expect(res.clearCookie).toHaveBeenCalledWith('accessToken', expect.not.objectContaining({ domain: 'unicores.site' }));
    expect(res.clearCookie).toHaveBeenCalledWith('refreshToken', expect.objectContaining({ domain: 'unicores.site' }));
    expect(res.clearCookie).toHaveBeenCalledWith('refreshToken', expect.not.objectContaining({ domain: 'unicores.site' }));
  });
});
