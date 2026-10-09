import AppError from "../utils/AppError.js";

/**
 * Middleware to verify Cloudflare Turnstile tokens.
 * Checks req.body.turnstileToken or req.headers['cf-turnstile-response'].
 */
export const verifyTurnstile = async (req, res, next) => {
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();

  // If Turnstile secret key is not configured (e.g. dev environment), allow request with a warning
  if (!secretKey) {
    if (process.env.NODE_ENV === "production") {
      console.warn("[Turnstile] WARNING: TURNSTILE_SECRET_KEY is missing in production environment!");
    }
    return next();
  }

  const token =
    req.body?.turnstileToken ||
    req.body?.cfTurnstileResponse ||
    req.headers["cf-turnstile-response"] ||
    req.headers["x-turnstile-token"];

  if (!token) {
    return next(new AppError("Cloudflare Turnstile verification token is missing.", 400));
  }

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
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

    if (!data.success) {
      console.warn("[Turnstile] Verification failed:", data["error-codes"]);
      return next(new AppError("Human verification failed. Please try again.", 400));
    }

    next();
  } catch (err) {
    console.error("[Turnstile] Verification request error:", err?.message || err);
    return next(new AppError("Turnstile verification service unavailable.", 500));
  }
};
