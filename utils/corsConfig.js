const productionOrigins = [
  "https://www.unicores.tech",
  "https://unicores.tech",
];

const developmentOrigins = ["http://localhost:5173"];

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

  return [...new Set(configuredOrigins.length ? configuredOrigins : developmentOrigins)];
};

export const createCorsOptions = (env = process.env) => {
  const allowedOrigins = resolveAllowedOrigins(env);

  return {
    origin: (origin, callback) => {
      callback(null, !origin || allowedOrigins.includes(origin));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Cache-Control",
      "X-Requested-With",
      "Idempotency-Key",
      "X-SafeExamBrowser-ConfigKeyHash",
      "X-SafeExamBrowser-RequestHash",
    ],
    exposedHeaders: ["Set-Cookie"],
  };
};
