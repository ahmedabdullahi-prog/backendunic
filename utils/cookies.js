const isProduction = process.env.NODE_ENV === "production" || process.env.RENDER === "true" || process.env.VERCEL === "1";
const explicitSecure = process.env.COOKIE_SECURE === "true" || process.env.COOKIE_SECURE === "1";
const explicitSameSite = process.env.COOKIE_SAMESITE?.trim().toLowerCase();

/** Access token lifetime — keep in sync with JWT expiresIn in token.service.js */
export const ACCESS_TOKEN_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours
export const REFRESH_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Shared options for authentication cookies (HttpOnly, Secure, SameSite)
 */
export const getAuthCookieOptions = (extra = {}, req = null) => {
  const requestIsSecure = Boolean(req?.secure || req?.headers?.["x-forwarded-proto"]?.includes("https"));
  const secure = isProduction || explicitSecure || requestIsSecure;
  const sameSite = explicitSameSite || (secure ? "none" : "lax");

  // Use explicit domain if configured (e.g. .unicores.tech if custom subdomain is used for backend).
  // Leave undefined by default for cross-site host-only cookies (e.g. Render backend on .onrender.com).
  const domain = process.env.COOKIE_DOMAIN?.trim() || undefined;

  const base = {
    httpOnly: true,
    secure,
    sameSite,
    path: "/",
  };

  if (domain) {
    base.domain = domain;
  }

  return {
    ...base,
    ...extra,
  };
};

/**
 * Set HttpOnly access token cookie
 */
export const setAccessTokenCookie = (res, accessToken, req = null) => {
  const options = getAuthCookieOptions({}, req);

  if (accessToken) {
    res.cookie("accessToken", accessToken, {
      ...options,
      maxAge: ACCESS_TOKEN_MAX_AGE_MS,
    });
  }
};

/**
 * Set HttpOnly refresh token cookie (keeps session across page reloads)
 */
export const setRefreshTokenCookie = (res, refreshToken, req = null) => {
  const options = getAuthCookieOptions({}, req);

  if (refreshToken) {
    res.cookie("refreshToken", refreshToken, {
      ...options,
      maxAge: REFRESH_TOKEN_MAX_AGE_MS,
    });
  }
};

/**
 * Set both auth cookies.
 * IMPORTANT: do NOT clear cookies first — clear+set in the same response can
 * race in some browsers and drop the new refreshToken, forcing re-login on refresh.
 */
export const setAuthCookies = (res, accessToken, refreshToken, req = null) => {
  setAccessTokenCookie(res, accessToken, req);
  setRefreshTokenCookie(res, refreshToken, req);
};

/**
 * Clear auth cookies across all possible domain scopes (logout only)
 */
export const clearAuthCookies = (res, req = null) => {
  const baseOptions = getAuthCookieOptions({}, req);

  const possibleDomains = [
    baseOptions.domain,
    ".unicores.tech",
    "unicores.tech",
    undefined,
  ];

  const uniqueDomains = Array.from(new Set(possibleDomains));

  uniqueDomains.forEach((domain) => {
    const opts = { ...baseOptions };
    if (domain) {
      opts.domain = domain;
    } else {
      delete opts.domain;
    }

    res.clearCookie("refreshToken", opts);
    res.clearCookie("accessToken", opts);
  });
};
