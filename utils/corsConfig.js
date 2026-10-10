const productionOrigins = [
  "https://www.unicores.tech",
  "https://unicores.tech",
];

const developmentOrigins = [
  ...productionOrigins,
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
];

export const resolveAllowedOrigins = (env = process.env) => {
  const isProduction =
    env.NODE_ENV === "production" ||
    env.RENDER === "true" ||
    env.VERCEL === "1" ||
    Boolean(env.WEBSITE_SITE_NAME || env.WEBSITE_INSTANCE_ID);

  if (isProduction) {
    return productionOrigins;
  }

  const configuredOrigins = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/u, ""))
    .filter(Boolean);

  return [...new Set([...developmentOrigins, ...configuredOrigins])];
};
