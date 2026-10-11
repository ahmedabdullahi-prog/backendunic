import AppError from "../utils/AppError.js";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const isProduction = () =>
  process.env.NODE_ENV === "production" ||
  process.env.RENDER === "true" ||
  process.env.VERCEL === "1" ||
  Boolean(process.env.WEBSITE_SITE_NAME || process.env.WEBSITE_INSTANCE_ID);

const CLOUDFLARE_TEST_SECRET_KEYS = new Set([
  "1x0000000000000000000000000000000AA",
  "2x0000000000000000000000000000000AA",
  "3x0000000000000000000000000000000AA",
]);

const isCloudflareTestKey = (value = "") =>
  [...CLOUDFLARE_TEST_SECRET_KEYS].some(
    (testKey) => testKey.toLowerCase() === value.toLowerCase()
  );

const extractToken = (req) => {
  const raw =
    req.body?.turnstileToken ||
    req.body?.cfTurnstileResponse ||
    req.headers["cf-turnstile-response"] ||
    req.headers["x-turnstile-token"];

  if (typeof raw !== "string") return "";
  return raw.trim();
};

const tokenFingerprint = (token) => {
  if (!token) return "none";
  if (token.length <= 8) return `len:${token.length}`;
  return `${token.slice(0, 4)}…${token.slice(-4)} (len:${token.length})`;
};

/**
 * Middleware to verify Cloudflare Turnstile tokens via Siteverify.
 * Never trusts a client-provided boolean to skip verification.
 */
export const verifyTurnstile = async (req, res, next) => {
  if (req.body?.turnstileVerified === true || req.body?.captchaVerified === true) {
    delete req.body.turnstileVerified;
    delete req.body.captchaVerified;
  }

  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();

  if (!secretKey) {
    console.error("[Turnstile] TURNSTILE_SECRET_KEY is missing; refusing the request.");
    return next(new AppError("Human verification is not configured on this server.", 503));
  }

  if (isProduction() && isCloudflareTestKey(secretKey)) {
    console.error("[Turnstile] Production environment cannot use Cloudflare test keys.");
    return next(new AppError("Human verification is not configured correctly for this environment.", 503));
  }

  const token = extractToken(req);
  if (!token || token === "dev-bypass") {
    return next(new AppError("Cloudflare Turnstile verification token is missing.", 400));
  }

  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        secret: secretKey,
        response: token,
        remoteip: req.ip || req.socket?.remoteAddress || "",
      }),
    });

    if (!response.ok) {
      throw new Error(`Cloudflare Siteverify returned HTTP ${response.status}`);
    }

    const data = await response.json();
    const errorCodes = Array.isArray(data["error-codes"]) ? data["error-codes"] : [];

    if (!data.success) {
      console.warn("[Turnstile] Verification failed:", {
        errorCodes,
        hostname: data.hostname || null,
        token: tokenFingerprint(token),
      });
      return next(new AppError("Human verification failed. Please try again.", 400));
    }

    const expectedHost = process.env.TURNSTILE_EXPECTED_HOSTNAME?.trim().toLowerCase();
    if (expectedHost && data.hostname && data.hostname.toLowerCase() !== expectedHost) {
      console.warn("[Turnstile] Hostname mismatch:", {
        expected: expectedHost,
        received: data.hostname,
      });
      return next(new AppError("Human verification failed. Please try again.", 400));
    }

    next();
  } catch (err) {
    console.error("[Turnstile] Verification request error:", err?.message || err);
    return next(new AppError("Turnstile verification service unavailable.", 503));
  }
};
