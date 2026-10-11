const isProduction = process.env.NODE_ENV === "production" ||
  process.env.RENDER === "true" ||
  process.env.VERCEL === "1" ||
  Boolean(process.env.WEBSITE_SITE_NAME || process.env.WEBSITE_INSTANCE_ID);
const explicitSecure = process.env.COOKIE_SECURE === "true" || process.env.COOKIE_SECURE === "1";
const explicitSameSite = process.env.COOKIE_SAMESITE?.trim().toLowerCase();

/** Access token lifetime — keep in sync with JWT expiresIn in token.service.js */
export const ACCESS_TOKEN_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes
export const REFRESH_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Shared options for authentication cookies (HttpOnly, Secure, SameSite)
 */
export const getAuthCookieOptions = (extra = {}, req = null) => {
  const requestIsSecure = Boolean(req?.secure || req?.headers?.["x-forwarded-proto"]?.includes("https"));
  const requestHost = (req?.headers?.["x-forwarded-host"] || req?.headers?.host || "")
    .split(",")[0]
    .trim()
    .replace(/:\d+$/, "")
    .toLowerCase();
  const isLocalRequest = ["localhost", "127.0.0.1", "::1"].includes(requestHost);
  const secure = isLocalRequest
    ? requestIsSecure
    : isProduction || explicitSecure || requestIsSecure;
  const sameSite = isLocalRequest ? "lax" : explicitSameSite || (secure ? "none" : "lax");
  let domain;

  if (isProduction && !isLocalRequest) {
    domain = process.env.COOKIE_DOMAIN?.trim() || undefined;
    if (!domain && process.env.SERVER_URL) {
      const serverHost = new URL(process.env.SERVER_URL).hostname.toLowerCase();
      domain = [".unicores.tech"].find(
        (candidate) => serverHost === candidate.slice(1) || serverHost.endsWith(candidate)
      );
    }
  }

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

/** Clear cookies using the same scope attributes used when setting them. */
export const clearAuthCookies = (res, req = null) => {
  const options = getAuthCookieOptions({}, req);
  res.clearCookie("refreshToken", options);
  res.clearCookie("accessToken", options);
};
