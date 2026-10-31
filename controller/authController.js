import { authService } from "../services/auth.service.js";
import { passwordService } from "../services/password.service.js";
import { registryService } from "../services/registry.service.js";
import { catchAsync } from "../utils/catchAsync.js";
import { resolveUniversityVerification } from "../utils/universityVerification.js";
import { formatResponse } from "../utils/response.js";
import { setAuthCookies, clearAuthCookies } from "../utils/cookies.js";
import AppError from "../utils/AppError.js";
import User from "../model/User.js";
import fs from "fs";
import { deleteCloudinaryResource } from "../utils/cloudinaryFiles.js";
import { logAuthDiagnostic } from "../utils/authDiagnostics.js";

// ─── Register ────────────────────────────────────────────────────────────────
export const register = catchAsync(async (req, res) => {
  const device = {
    deviceId: req.body.deviceId || null,
    userAgent: req.headers["user-agent"] || null,
  };

  const result = await authService.register({ ...req.body, device });
  return res.status(201).json(
    formatResponse(true, "Registration successful. Please check your email for the verification code.", result)
  );
});

// ─── Verify Email ─────────────────────────────────────────────────────────────
export const verifyEmail = catchAsync(async (req, res) => {
  const { email, code } = req.body;
  const result = await authService.verifyEmail(email, code);
  return res.status(200).json(
    formatResponse(true, "Email verified successfully.", result)
  );
});

// ─── Resend Verification Code ─────────────────────────────────────────────────
export const resendVerificationCode = catchAsync(async (req, res) => {
  const { email } = req.body;
  await authService.resendVerificationCode(email);
  return res.status(200).json(
    formatResponse(true, "If an account needs verification, a new code has been sent.")
  );
});

// ─── Login ────────────────────────────────────────────────────────────────────
export const login = catchAsync(async (req, res) => {
  const device = {
    deviceId: req.body.deviceId || null,
    userAgent: req.headers["user-agent"] || null,
  };
  const ip = req.ip || req.socket?.remoteAddress;
  const result = await authService.login({ ...req.body, device, ip });
  setAuthCookies(res, result.accessToken, result.refreshToken, req);
  return res.status(200).json(
    formatResponse(true, "Login successful.", { user: result.user, accessToken: result.accessToken })
  );
});

// ─── Google OAuth Credential (Google One Tap / @react-oauth/google) ─────────
export const googleAuthCredential = catchAsync(async (req, res) => {
  const { credential, deviceId } = req.body;
  const device = {
    deviceId: deviceId || null,
    userAgent: req.headers["user-agent"] || null,
  };
  const ip = req.ip || req.socket?.remoteAddress;
  const result = await authService.loginWithGoogleCredential(credential, device, ip);
  setAuthCookies(res, result.accessToken, result.refreshToken, req);
  return res.status(200).json(
    formatResponse(true, "Google authentication successful.", { user: result.user, accessToken: result.accessToken })
  );
});

// ─── Logout ───────────────────────────────────────────────────────────────────
export const logout = catchAsync(async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken;
    if (refreshToken) {
      await authService.logout(req.user?.id, refreshToken);
    }
  } finally {
    clearAuthCookies(res, req);
  }
  return res.status(200).json(
    formatResponse(true, "Logged out successfully.")
  );
});

// ─── Get Current User ─────────────────────────────────────────────────────────
export const me = catchAsync(async (req, res) => {
  const user = await authService.me(req.user.id);
  return res.status(200).json(
    formatResponse(true, "User profile fetched successfully.", user)
  );
});

// ─── Refresh Token ────────────────────────────────────────────────────────────
export const refreshToken = catchAsync(async (req, res) => {
  const refreshToken = req.cookies.refreshToken;
  if (!refreshToken) {
    logAuthDiagnostic({
      req,
      middleware: "refreshToken",
      outcome: "rejected",
      reason: "MISSING_REFRESH_TOKEN",
    });
    clearAuthCookies(res, req);
    throw new AppError("Session expired. Please log in again.", 401);
  }

  const device = {
    deviceId: req.body?.deviceId || null,
    userAgent: req.headers["user-agent"] || null,
  };
  const ip = req.ip || req.socket?.remoteAddress;

  let rotatedTokens;
  try {
    rotatedTokens = await authService.rotateRefreshToken(refreshToken, device, ip);
  } catch (err) {
    logAuthDiagnostic({
      req,
      middleware: "refreshToken",
      outcome: "rejected",
      reason: err.statusCode === 401 ? "REFRESH_TOKEN_REJECTED" : "REFRESH_FAILED",
    });
    if (err.statusCode === 401) clearAuthCookies(res, req);
    throw err;
  }

  const { accessToken, refreshToken: newRefreshToken } = rotatedTokens;
  setAuthCookies(res, accessToken, newRefreshToken, req);
  logAuthDiagnostic({
    req,
    middleware: "refreshToken",
    outcome: "accepted",
    reason: "REFRESH_SUCCEEDED",
  });

  return res.status(200).json(
    formatResponse(true, "Token refreshed successfully.", { accessToken })
  );
});

// ─── Forgot Password ──────────────────────────────────────────────────────────
export const forgotPassword = catchAsync(async (req, res) => {
  await passwordService.forgotPassword(req.body.email);
  return res.status(200).json(
    formatResponse(true, "If an eligible account exists and email delivery is available, password reset instructions will be sent.")
  );
});

// ─── Reset Password ───────────────────────────────────────────────────────────
export const resetPassword = catchAsync(async (req, res) => {
  const { email, code, newPassword } = req.body;
  await passwordService.resetPassword(email, code, newPassword);
  return res.status(200).json(
    formatResponse(true, "Password has been reset successfully.")
  );
});

// ─── Update Password (authenticated) ─────────────────────────────────────────
export const updatePassword = catchAsync(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  await passwordService.updatePassword(req.user.id, currentPassword, newPassword);
  return res.status(200).json(
    formatResponse(true, "Password updated successfully.")
  );
});

// ─── Check University ID ──────────────────────────────────────────────────────
export const checkUniversityId = catchAsync(async (req, res) => {
  const result = await registryService.checkUniversityId(req.body.universityId);
  return res.status(200).json(
    formatResponse(
      true,
      result.accountType === "librarian"
        ? "Librarian ID found. Sign in to continue."
        : "University ID is valid and available for claiming.",
      result
    )
  );
});

export const checkLibrarianId = catchAsync(async (req, res) => {
  const result = await registryService.checkLibrarianId(req.body.universityId);
  return res.status(200).json(
    formatResponse(true, "Librarian ID found. Enter the librarian password to sign in.", result)
  );
});

// ─── Confirm University ID ────────────────────────────────────────────────────
export const confirmUniversityId = catchAsync(async (req, res) => {
  const result = await registryService.confirmUniversityId(req.user.id, req.body);
  return res.status(200).json(
    formatResponse(true, "University ID verified and linked successfully.", result)
  );
});

// ─── Update Profile ───────────────────────────────────────────────────────────
export const updateProfile = catchAsync(async (req, res) => {
  const { name, email, displayName, phone, department, bio, skills, preferredLanguage } = req.body;
  const rejectProfileUpdate = async (status, message) => {
    if (req.file?.filename) {
      await deleteCloudinaryResource(req.file.filename, "image", "upload");
    }
    return res.status(status).json(formatResponse(false, message));
  };

  for (const [field, value] of Object.entries({ name, email, displayName, phone, department, bio })) {
    if (value !== undefined && typeof value !== "string") {
      return rejectProfileUpdate(400, `${field} must be text.`);
    }
  }
  if (typeof name === "string" && (!name.trim() || name.trim().length > 100)) {
    return rejectProfileUpdate(400, "Name must be between 1 and 100 characters.");
  }
  if (typeof department === "string" && department.length > 100) {
    return rejectProfileUpdate(400, "Department must be 100 characters or fewer.");
  }
  if (typeof phone === "string" && phone.length > 30) {
    return rejectProfileUpdate(400, "Phone must be 30 characters or fewer.");
  }
  if (typeof bio === "string" && bio.length > 280) {
    return rejectProfileUpdate(400, "About text must be 280 characters or fewer.");
  }

  if (email) {
    const conflict = await User.findOne({
      email: email.trim().toLowerCase(),
      _id: { $ne: req.user.id },
    });
    if (conflict) {
      return rejectProfileUpdate(400, "Email is already in use.");
    }
  }

  const update = {};
  if (name !== undefined) {
    update.name = name.trim();
    update.fullName = name.trim();
  }
  if (email !== undefined) update.email = email.trim().toLowerCase();
  if (displayName !== undefined) update.displayName = displayName.trim();
  if (phone !== undefined) update.phone = phone.trim();
  if (department !== undefined) update.department = department.trim();
  if (bio !== undefined) update.bio = bio.slice(0, 280);
  if (preferredLanguage !== undefined && ["en", "so"].includes(preferredLanguage)) {
    update.preferredLanguage = preferredLanguage;
  }
  if (skills !== undefined) {
    if (Array.isArray(skills)) {
      update.skills = skills;
    } else if (typeof skills === "string") {
      try { update.skills = JSON.parse(skills); } catch { update.skills = [skills]; }
    }
  }

  let previousPhotoPublicId = null;
  let previousPhotoPath = null;
  if (req.file) {
    const current = await User.findById(req.user.id).select("photo avatar photoPublicId");
    if (!current) {
      await deleteCloudinaryResource(req.file.filename, "image", "upload");
      return res.status(404).json(formatResponse(false, "User not found."));
    }
    previousPhotoPublicId = current.photoPublicId;
    previousPhotoPath = current.photo || current.avatar;

    const photoPath = req.file.path.replace(/\\/g, "/");
    update.photo = photoPath;
    update.avatar = photoPath;
    update.photoPublicId = req.file.filename;
  }

  let user;
  try {
    user = await User.findByIdAndUpdate(req.user.id, update, {
      returnDocument: "after",
      runValidators: true,
    }).select("name fullName email role photo avatar photoPublicId displayName phone department bio skills preferredLanguage status isUniversityVerified universityVerified universityId createdAt").lean();
  } catch (error) {
    if (req.file?.filename) {
      await deleteCloudinaryResource(req.file.filename, "image", "upload");
    }
    throw error;
  }

  if (!user) return res.status(404).json(formatResponse(false, "User not found."));
  user.isUniversityVerified = resolveUniversityVerification(user);

  if (req.file) {
    if (previousPhotoPublicId && previousPhotoPublicId !== req.file.filename) {
      await deleteCloudinaryResource(previousPhotoPublicId, "image", "upload");
    } else if (previousPhotoPath?.startsWith("uploads/")) {
      fs.unlink(previousPhotoPath, () => {});
    }
  }

  return res.status(200).json(
    formatResponse(true, "Profile updated successfully.", { user })
  );
});

// ─── Firebase Config ─────────────────────────────────────────────────────────
const publicFirebaseConfig = () => ({
  apiKey: process.env.FIREBASE_API_KEY || null,
  authDomain: process.env.FIREBASE_AUTH_DOMAIN || null,
  projectId: process.env.FIREBASE_PROJECT_ID || null,
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET || null,
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || null,
  appId: process.env.FIREBASE_APP_ID || null,
});

export const getFirebaseConfig = catchAsync(async (_req, res) => {
  res.json(formatResponse(true, "Firebase config fetched.", publicFirebaseConfig()));
});

// ─── FCM Token ───────────────────────────────────────────────────────────────
export const saveFcmToken = catchAsync(async (req, res) => {
  const { token } = req.body;
  if (!token || typeof token !== "string" || token.length < 20) {
    return res.status(400).json(formatResponse(false, "Invalid token."));
  }

  const user = await User.findById(req.user.id).select("+fcmTokens");
  if (!user) {
    return res.status(404).json(formatResponse(false, "User not found."));
  }

  const cleaned = token.trim();
  const existing = new Set([...(user.fcmTokens ?? [])]);
  existing.add(cleaned);
  user.fcmTokens = [...existing].slice(-10);
  await user.save();

  res.json(formatResponse(true, "Push token saved."));
});