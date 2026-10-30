import express from "express";
import passport from "passport";

import {
  register,
  verifyEmail,
  resendVerificationCode,
  login,
  googleAuthCredential,
  logout,
  me,
  refreshToken,
  forgotPassword,
  resetPassword,
  updatePassword,
  checkUniversityId,
  confirmUniversityId,
  updateProfile,
  getFirebaseConfig,
  saveFcmToken,
  checkLibrarianId,
} from "../controller/authController.js";

import { uploadProfilePhoto } from "../middleware/uploadProfile.js";
import { protect } from "../middleware/AuthMiddleware.js";
import { validate } from "../middleware/validate.js";
import { verifyTurnstile } from "../middleware/turnstile.middleware.js";
import { authService } from "../services/auth.service.js";
import { setAuthCookies } from "../utils/cookies.js";
import {
  loginLimiter,
  registerLimiter,
  passwordResetLimiter,
} from "../middleware/rateLimiter.js";
import {
  registerSchema,
  loginSchema,
  googleAuthSchema,
  verifyEmailSchema,
  resendCodeSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  updatePasswordSchema,
  checkUniversityIdSchema,
  confirmUniversityIdSchema,
} from "../Validators/auth.validator.js";
import { resolveFrontendUrl } from "../utils/googleAuthConfig.js";

const authRoutes = express.Router();
const googleFrontendUrl = resolveFrontendUrl(process.env);

/* ─── Authentication ──────────────────────────────────────────────────────── */
authRoutes.post("/register", registerLimiter, verifyTurnstile, validate(registerSchema), register);
authRoutes.post("/login", loginLimiter, verifyTurnstile, validate(loginSchema), login);
authRoutes.post("/logout", protect, logout);
authRoutes.post("/refresh", refreshToken);
authRoutes.post("/refresh-token", refreshToken);
authRoutes.get("/me", protect, me);

/* ─── Email Verification ──────────────────────────────────────────────────── */
authRoutes.post("/verify-email", validate(verifyEmailSchema), verifyEmail);
authRoutes.post("/resend-code", validate(resendCodeSchema), resendVerificationCode);

/* ─── Password Management ────────────────────────────────────────────────── */
authRoutes.post("/forgot-password", passwordResetLimiter, verifyTurnstile, validate(forgotPasswordSchema), forgotPassword);
authRoutes.post("/reset-password", passwordResetLimiter, validate(resetPasswordSchema), resetPassword);
authRoutes.put("/update-password", protect, validate(updatePasswordSchema), updatePassword);

/* ─── Profile ─────────────────────────────────────────────────────────────── */
authRoutes.put("/profile", protect, uploadProfilePhoto.single("photo"), updateProfile);

/* ─── University ID Verification ─────────────────────────────────────────── */
authRoutes.post("/university/check", protect, validate(checkUniversityIdSchema), checkUniversityId);
authRoutes.post(
  "/university/librarian/check",
  loginLimiter,
  validate(checkUniversityIdSchema),
  checkLibrarianId
);
authRoutes.post("/university/confirm", protect, validate(confirmUniversityIdSchema), confirmUniversityId);

/* ─── Firebase Push Notifications ─────────────────────────────────────────── */
authRoutes.get("/firebase-config", getFirebaseConfig);
authRoutes.post("/fcm-token", protect, saveFcmToken);

/* ─── Google OAuth (One Tap & Credential Verification) ───────────────────── */
authRoutes.post("/google", validate(googleAuthSchema), googleAuthCredential);
authRoutes.post("/google-one-tap", validate(googleAuthSchema), googleAuthCredential);

/* ─── Google OAuth (Passport Redirect Fallback Flow) ─────────────────────── */
authRoutes.get(
  "/google",
  passport.authenticate("google", { scope: ["profile", "email"] })
);

authRoutes.get(
  "/google/callback",
  (req, res, next) => {
    passport.authenticate("google", { session: false }, async (err, googleUser) => {
      const clientUrl = googleFrontendUrl;

      if (err || !googleUser) {
        const msg = encodeURIComponent(err?.message || "Authentication failed");
        return res.redirect(`${clientUrl}/oauth-callback?error=${msg}`);
      }

      try {
        const device = {
          deviceId: null,
          userAgent: req.headers["user-agent"] || null,
        };
        const ip = req.ip || req.socket?.remoteAddress;
        const { accessToken, refreshToken } = await authService.loginWithGoogle(googleUser, device, ip);

        setAuthCookies(res, accessToken, refreshToken, req);

        return res.redirect(`${clientUrl}/oauth-callback`);
      } catch (serviceErr) {
        const msg = encodeURIComponent(serviceErr.message || "Login failed");
        return res.redirect(`${clientUrl}/oauth-callback?error=${msg}`);
      }
    })(req, res, next);
  }
);

export default authRoutes;