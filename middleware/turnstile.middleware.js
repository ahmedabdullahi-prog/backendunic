import AppError from "../utils/AppError.js";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const isProduction = () =>
  process.env.NODE_ENV === "production" || process.env.RENDER === "true" || process.env.VERCEL === "1";

const isExplicitDevBypass = () =>
  !isProduction() && String(process.env.TURNSTILE_BYPASS || "").toLowerCase() === "true";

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
    if (isProduction()) {
      console.error("[Turnstile] TURNSTILE_SECRET_KEY is missing; refusing the request.");
      return next(new AppError("Human verification is unavailable. Please try again later.", 503));
    }

    if (isExplicitDevBypass()) {
      console.warn("[Turnstile] Dev bypass enabled (TURNSTILE_BYPASS=true). Skipping Siteverify.");
      return next();
    }

    console.warn("[Turnstile] Secret key is not configured. Set TURNSTILE_SECRET_KEY or TURNSTILE_BYPASS=true for local development.");
    return next(new AppError("Human verification is not configured on this server.", 503));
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
