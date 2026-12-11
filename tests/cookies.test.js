import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('auth cookie configuration', () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.NODE_ENV;
    delete process.env.COOKIE_SECURE;
    delete process.env.COOKIE_SAMESITE;
    delete process.env.COOKIE_DOMAIN;
    delete process.env.RENDER;
    delete process.env.SERVER_URL;
    delete process.env.WEBSITE_SITE_NAME;
    delete process.env.WEBSITE_INSTANCE_ID;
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
process.env.SERVER_URL = 'https://apii.unicores.tech';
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
    process.env.SERVER_URL = 'https://apii.unicores.tech';

    const { setAuthCookies } = await import('../utils/cookies.js');
    const res = { cookie: vi.fn(), clearCookie: vi.fn() };

    setAuthCookies(res, 'access-token', 'refresh-token');

    const refreshCookieCall = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    expect(refreshCookieCall[2].domain).toBe('.unicores.tech');
  });

  it('shares production cookies with the frontend when Azure omits SERVER_URL', async () => {
    process.env.WEBSITE_SITE_NAME = 'unicore-api';

    const { setAuthCookies } = await import('../utils/cookies.js');
    const res = { cookie: vi.fn(), clearCookie: vi.fn() };

    setAuthCookies(res, 'access-token', 'refresh-token', {
      secure: true,
      headers: { host: 'apii.unicores.tech' },
    });

    const accessCookie = res.cookie.mock.calls.find(([name]) => name === 'accessToken');
    const refreshCookie = res.cookie.mock.calls.find(([name]) => name === 'refreshToken');
    expect(accessCookie[2]).toMatchObject({
      domain: '.unicores.tech',
      httpOnly: true,
      path: '/',
      sameSite: 'none',
      secure: true,
    });
    expect(refreshCookie[2]).toMatchObject({
      domain: '.unicores.tech',
      httpOnly: true,
      path: '/',
      sameSite: 'none',
      secure: true,
    });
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
    process.env.SERVER_URL = 'https://apii.unicores.tech';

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
    expect(res.clearCookie).toHaveBeenCalledWith('accessToken', expect.not.objectContaining({ domain: expect.anything() }));
    expect(res.clearCookie).toHaveBeenCalledWith('refreshToken', expect.not.objectContaining({ domain: expect.anything() }));
    expect(res.clearCookie).toHaveBeenCalledTimes(4);
  });

  it('removes legacy host-only production cookies before setting shared-domain cookies', async () => {
    process.env.NODE_ENV = 'production';
    process.env.SERVER_URL = 'https://apii.unicores.tech';

    const { setAuthCookies } = await import('../utils/cookies.js');
    const res = { cookie: vi.fn(), clearCookie: vi.fn() };

    setAuthCookies(res, 'new-access-token', 'new-refresh-token', {
      secure: true,
      headers: { host: 'apii.unicores.tech' },
    });

    expect(res.clearCookie).toHaveBeenCalledWith('refreshToken', expect.not.objectContaining({ domain: expect.anything() }));
    expect(res.clearCookie).toHaveBeenCalledWith('accessToken', expect.not.objectContaining({ domain: expect.anything() }));
    expect(res.cookie).toHaveBeenCalledWith(
      'accessToken',
      'new-access-token',
      expect.objectContaining({ domain: '.unicores.tech' }),
    );
    expect(res.cookie).toHaveBeenCalledWith(
      'refreshToken',
      'new-refresh-token',
      expect.objectContaining({ domain: '.unicores.tech' }),
    );
  });
});
