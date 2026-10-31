const isProductionEnvironment = (env) =>
  env.NODE_ENV === "production" ||
  env.RENDER === "true" ||
  env.VERCEL === "1" ||
  Boolean(env.WEBSITE_SITE_NAME || env.WEBSITE_INSTANCE_ID);

const getRoute = (req) => {
  if (req.route?.path) return `${req.baseUrl || ""}${req.route.path}`;
  return String(req.originalUrl || "")
    .split("?")[0]
    .replace(/\/[A-Za-z0-9_-]{32,}(?=\/|$)/g, "/[redacted]");
};

export function logAuthDiagnostic({ req, middleware, outcome, reason }) {
  const record = {
    environment: isProductionEnvironment(process.env) ? "production" : "development",
    backendVersion: process.env.BUILD_VERSION || process.env.npm_package_version || "1.1",
    middleware,
    method: req.method || null,
    route: getRoute(req),
    origin: req.headers?.origin || null,
    host: req.headers?.["x-forwarded-host"] || req.headers?.host || null,
    accessTokenCookiePresent: Boolean(req.cookies?.accessToken),
    refreshTokenCookiePresent: Boolean(req.cookies?.refreshToken),
    legacyTokenCookiePresent: Boolean(req.cookies?.token),
    authorizationHeaderPresent: /^Bearer\s+\S+$/i.test(req.headers?.authorization || ""),
    outcome,
    reason,
  };

  (outcome === "accepted" ? console.info : console.warn)("[authentication]", record);
}
