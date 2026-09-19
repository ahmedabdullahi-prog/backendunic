import crypto from "crypto";
import { OAuth2Client } from "google-auth-library";
import { userRepository } from "../repositories/user.js";
import { tokenService } from "./token.service.js";
import { verificationService } from "./verification.service.js";
import { passwordService } from "./password.service.js";
import { sendEmail } from "./emailService.js";
import RefreshToken from "../model/RefreshToken.js";
import User from "../model/User.js";
import { getCachedPermissions } from "../middleware/Rbac.js";
import { getSocketEmitter } from "../socket/socketEmitter.js";
import AppError from "../utils/AppError.js";
import axios from "axios";
import Registry from "../model/Registry.js";
import {
  buildGoogleTokenInfoCandidates,
  normalizeGoogleCredentialInput,
  resolveGoogleClientIds,
} from "../utils/googleAuthConfig.js";

const hashToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

export const verifyRecaptcha = async (token) => {
  const isDevelopment = process.env.NODE_ENV !== "production";

  if (!token) {
    return false;
  }

  if (!process.env.RECAPTCHA_SECRET_KEY) {
    console.warn("[reCAPTCHA] Secret key missing. Skipping verification in non-production mode.");
    return isDevelopment;
  }

  try {
    const response = await axios.post(
      "https://www.google.com/recaptcha/api/siteverify",
      null,
      {
        params: {
          secret: process.env.RECAPTCHA_SECRET_KEY,
          response: token,
        },
        timeout: 15000,
      }
    );

    console.log("reCAPTCHA response:", response.data);
    return response.data?.success === true;
  } catch (error) {
    const isTimeout = error.code === "ECONNABORTED" || error.code === "ETIMEDOUT" || error.message?.includes("timeout");

    console.error("reCAPTCHA verify error:", {
      message: error.message,
      code: error.code,
      response: error.response?.data,
    });

    if (isDevelopment && isTimeout) {
      console.warn("[reCAPTCHA] Google verification timed out; allowing signup in development mode.");
      return true;
    }

    return false;
  }
};
export const authService = {
  // ─── Register ──────────────────────────────────────────────────────────────
  async register({ name, email, password, device, captchaToken }) {

    const captchaValid = await verifyRecaptcha(captchaToken);

    if (!captchaValid) {
      throw new AppError("Captcha verification failed.", 400);
    }
    const existing = await userRepository.findByEmail(email);
    if (existing) throw new AppError("An account with this email already exists.", 400);

    if (!passwordService.validateStrength(password)) {
      throw new AppError(
        "Password must be at least 8 characters and include uppercase, lowercase, number, and special character.",
        400
      );
    }

    const deviceEntry = this._buildDeviceEntry(device);

    const user = await userRepository.create({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password,
      role: "guest",
      isVerified: false,
      isUniversityVerified: false,
      provider: "local",
      status: "active",
      devices: deviceEntry ? [deviceEntry] : [],
    });

    try {
      await verificationService.sendVerificationOTP(user._id, user.email, user.name);
      const socketEmitter = getSocketEmitter();
      if (socketEmitter?.emitDashboardStatsUpdated) {
        try {
          socketEmitter.emitDashboardStatsUpdated();
        } catch (socketErr) {
          console.warn("[Register] Dashboard stats emit skipped:", socketErr.message);
        }
      }
    } catch (err) {
      console.error("[Register] Failed to send verification OTP:", err.message);
    }

    return {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
    };
  },

  // ─── Verify Email ───────────────────────────────────────────────────────────
  async verifyEmail(email, otp) {
    const user = await verificationService.verifyEmail(email, otp);
    return {
      id: user._id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
    };
  },

  // ─── Resend Verification Code ───────────────────────────────────────────────
  async resendVerificationCode(email) {
    const user = await userRepository.findByEmail(email);
    if (!user) throw new AppError("No account found with this email.", 404);
    if (user.emailVerified) throw new AppError("This email is already verified.", 400);
    await verificationService.sendVerificationOTP(user._id, user.email, user.name);
    return true;
  },

  // ─── Login ──────────────────────────────────────────────────────────────────
  async login({ email, password, device, ip }) {
    const user = await userRepository.findByEmail(email);

    if (!user || user.provider !== "local") {
      throw new AppError("Invalid email or password.", 401);
    }

    const isPasswordCorrect = await passwordService.comparePassword(password, user.password);
    if (!isPasswordCorrect) throw new AppError("Invalid email or password.", 401);

    if (!user.emailVerified) {
      try {
        await verificationService.sendVerificationOTP(user._id, user.email, user.name);
      } catch (err) {
        console.error("[Login] Failed to resend OTP:", err.message);
      }
      throw new AppError(
        "Please verify your email before logging in. A new code has been sent.",
        403
      );
    }

    if (user.status !== "active") {
      throw new AppError(`Account is ${user.status}. Please contact support.`, 403);
    }

    const deviceEntry = this._buildDeviceEntry(device);
    if (deviceEntry) {
      this._recordDevice(user, deviceEntry);
    }

    const { accessToken, refreshToken } = this._issueTokens(user);
    const family = crypto.randomUUID();
    await this._saveRefreshTokenDoc({
      userId: user._id,
      rawRefreshToken: refreshToken,
      family,
      device: deviceEntry,
      ip,
    });

    user.lastLogin = new Date();
    await userRepository.save(user);

    return {
      user: await this._formatUser(user),
      accessToken,
      refreshToken,
    };
  },

  // ─── Google Credential Auth (Google One Tap / @react-oauth/google) ─────────
  async loginWithGoogleCredential(credential, device, ip, requestedClientId = null) {
    const normalizedCredential = normalizeGoogleCredentialInput(credential);
    if (!normalizedCredential?.token) {
      throw new AppError("Google credential is required.", 400);
    }

    const googleClientIds = resolveGoogleClientIds(process.env, requestedClientId);
    if (!googleClientIds.length) {
      throw new AppError("Google authentication is not configured on this server.", 500);
    }

    let payload;
    let verificationError;

    for (const googleClientId of googleClientIds) {
      const googleClient = new OAuth2Client(googleClientId);

      try {
        if (normalizedCredential.tokenType === "access_token") {
          const tokenInfo = await googleClient.getTokenInfo(normalizedCredential.token);
          payload = {
            sub: tokenInfo.sub,
            email: tokenInfo.email,
            email_verified: tokenInfo.email_verified ?? (tokenInfo.email ? true : undefined),
          };
          break;
        }

        const ticket = await googleClient.verifyIdToken({
          idToken: normalizedCredential.token,
          audience: googleClientIds,
        });
        payload = ticket.getPayload();
        break;
      } catch (err) {
        verificationError = err;
      }
    }

    if (!payload) {
      const tokenInfoCandidates = buildGoogleTokenInfoCandidates(normalizedCredential);

      for (const candidate of tokenInfoCandidates) {
        try {
          const response = await axios.get("https://oauth2.googleapis.com/tokeninfo", {
            params: candidate.params,
            timeout: 10000,
          });

          const tokenInfo = response.data || {};
          const aud = tokenInfo.aud;
          const azp = tokenInfo.azp;

          if (aud && !googleClientIds.includes(aud) && !googleClientIds.includes(azp)) {
            verificationError = new AppError(
              `Google credential was issued for a different client. Expected one of: ${googleClientIds.join(", ")}`,
              401
            );
            continue;
          }

          payload = {
            sub: tokenInfo.sub,
            email: tokenInfo.email,
            email_verified: tokenInfo.email_verified ?? (tokenInfo.email ? true : undefined),
            name: tokenInfo.name,
            picture: tokenInfo.picture,
          };
          break;
        } catch (fallbackErr) {
          verificationError = fallbackErr;
        }
      }

      if (!payload) {
        try {
          const userInfoResponse = await axios.get("https://www.googleapis.com/oauth2/v3/userinfo", {
            headers: {
              Authorization: `Bearer ${normalizedCredential.token}`,
            },
            timeout: 10000,
          });

          const userInfo = userInfoResponse.data || {};
          if (userInfo.email) {
            payload = {
              sub: userInfo.sub,
              email: userInfo.email,
              email_verified: userInfo.email_verified ?? true,
              name: userInfo.name,
              picture: userInfo.picture,
            };
          }
        } catch (userInfoErr) {
          verificationError = userInfoErr;
        }
      }
    }

    if (!payload) {
      const errorMessage = verificationError?.response?.data?.error_description
        || verificationError?.response?.data?.error
        || verificationError?.message
        || "Unknown error";

      console.error("[GoogleAuth] Credential verification failed:", {
        clientIds: googleClientIds,
        tokenType: normalizedCredential.tokenType,
        message: errorMessage,
      });
      throw new AppError("Invalid Google credential token.", 401);
    }

    const email = payload.email?.toLowerCase();
    const googleId = payload.sub;
    const name = payload.name || payload.given_name || email?.split("@")[0] || "Google User";
    const photo = payload.picture;

    if (!email) throw new AppError("Google account has no verified email.", 400);

    let user = await User.findOne({ $or: [{ googleId }, { email }] });

    if (!user) {
      user = await User.create({
        email,
        name,
        fullName: name,
        avatar: photo,
        photo,
        googleId,
        role: "student",
        provider: "google",
        emailVerified: true,
        isVerified: true,
        status: "active",
        lastLogin: new Date(),
      });
    } else {
      user.googleId = user.googleId || googleId;
      user.provider = "google";
      user.emailVerified = true;
      user.isVerified = true;
      user.avatar = user.avatar || photo;
      user.photo = user.photo || photo;
      user.lastLogin = new Date();
      await user.save();
    }

    if (user.status !== "active") {
      throw new AppError(`Account is ${user.status}. Please contact support.`, 403);
    }

    const deviceEntry = this._buildDeviceEntry(device);
    if (deviceEntry) {
      this._recordDevice(user, deviceEntry);
    }

    const { accessToken, refreshToken } = this._issueTokens(user);
    const family = crypto.randomUUID();
    await this._saveRefreshTokenDoc({
      userId: user._id,
      rawRefreshToken: refreshToken,
      family,
      device: deviceEntry,
      ip,
    });

    return {
      user: await this._formatUser(user),
      accessToken,
      refreshToken,
    };
  },

  // ─── Google Passport Callback Login ─────────────────────────────────────────
  async loginWithGoogle(googleUser, device, ip) {
    if (googleUser.status !== "active") {
      throw new AppError(`Account is ${googleUser.status}. Contact support.`, 403);
    }

    const deviceEntry = this._buildDeviceEntry(device);
    if (deviceEntry) {
      this._recordDevice(googleUser, deviceEntry);
    }

    const { accessToken, refreshToken } = this._issueTokens(googleUser);
    const family = crypto.randomUUID();
    await this._saveRefreshTokenDoc({
      userId: googleUser._id,
      rawRefreshToken: refreshToken,
      family,
      device: deviceEntry,
      ip,
    });

    googleUser.lastLogin = new Date();
    await googleUser.save();

    return {
      user: await this._formatUser(googleUser),
      accessToken,
      refreshToken,
    };
  },

  // ─── Logout ─────────────────────────────────────────────────────────────────
  async logout(userId, rawRefreshToken) {
    if (!rawRefreshToken) return true;
    const tokenHash = hashToken(rawRefreshToken);
    await RefreshToken.deleteOne({ tokenHash });
    return true;
  },

  // ─── Rotate Refresh Token ───────────────────────────────────────────────────
  async rotateRefreshToken(oldRefreshToken, device, ip) {
    const decoded = tokenService.verifyRefreshToken(oldRefreshToken);
    if (!decoded) throw new AppError("Invalid or expired refresh token.", 401);
    const userId = decoded.id;

    const hashedOld = hashToken(oldRefreshToken);
    const existingDoc = await RefreshToken.findOne({ tokenHash: hashedOld });

    // Concurrent tab / React Strict Mode can hit refresh twice with the same
    // cookie. If this token was just rotated (< 30s), reuse the latest active
    // token in the family instead of treating it as theft.
    if (existingDoc?.isRevoked) {
      const revokedAt = existingDoc.updatedAt ? new Date(existingDoc.updatedAt).getTime() : 0;
      const withinGrace = Date.now() - revokedAt < 30_000;
      if (withinGrace && existingDoc.family) {
        const latest = await RefreshToken.findOne({
          family: existingDoc.family,
          isRevoked: false,
          expiresAt: { $gt: new Date() },
        }).sort({ createdAt: -1 });

        const user = await userRepository.findById(userId);
        if (!user || user.status !== "active") {
          throw new AppError("User account disabled or not found.", 401);
        }

        // Issue a fresh access token; keep the current refresh cookie if still valid,
        // otherwise mint a new refresh token in the same family.
        const { accessToken, refreshToken: newRefreshToken } = this._issueTokens(user);
        if (!latest) {
          await this._saveRefreshTokenDoc({
            userId: user._id,
            rawRefreshToken: newRefreshToken,
            family: existingDoc.family,
            device: this._buildDeviceEntry(device),
            ip,
          });
          return { accessToken, refreshToken: newRefreshToken };
        }
        // Client still has the revoked cookie — replace with a new refresh token
        await RefreshToken.updateOne({ _id: latest._id }, { isRevoked: true });
        await this._saveRefreshTokenDoc({
          userId: user._id,
          rawRefreshToken: newRefreshToken,
          family: existingDoc.family,
          device: this._buildDeviceEntry(device),
          ip,
        });
        return { accessToken, refreshToken: newRefreshToken };
      }

      if (existingDoc.family) {
        await RefreshToken.updateMany({ family: existingDoc.family }, { isRevoked: true });
      }
      throw new AppError(
        "Security alert: Refresh token invalid or reused. Please log in again.",
        401
      );
    }

    if (!existingDoc) {
      throw new AppError("Invalid or expired refresh token.", 401);
    }

    // Revoke old token document
    existingDoc.isRevoked = true;
    await existingDoc.save();

    const user = await userRepository.findById(userId);
    if (!user || user.status !== "active") {
      throw new AppError("User account disabled or not found.", 401);
    }

    const { accessToken, refreshToken: newRefreshToken } = this._issueTokens(user);
    await this._saveRefreshTokenDoc({
      userId: user._id,
      rawRefreshToken: newRefreshToken,
      family: existingDoc.family,
      device: this._buildDeviceEntry(device),
      ip,
    });

    return { accessToken, refreshToken: newRefreshToken };
  },

  // ─── Get Profile ────────────────────────────────────────────────────────────
  async me(userId) {
    const user = await userRepository.findById(userId);
    if (!user) throw new AppError("User not found.", 404);

    // Gender lives only on Registry — look it up by the universityId
    // the user already claimed, rather than duplicating it onto User.
    let gender = null;
    if (user.universityId) {
      const registry = await Registry.findOne({ universityId: user.universityId })
        .select("gender")
        .lean();
      gender = registry?.gender ?? null;
    }

    return {
      id: user._id,
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      photo: user.photo,
      photoPublicId: user.photoPublicId,
      displayName: user.displayName,
      phone: user.phone,
      department: user.department,
      bio: user.bio,
      skills: user.skills,
      preferredLanguage: user.preferredLanguage,
      fullName: user.fullName || user.name,
      role: user.role,
      permissions: await getCachedPermissions(user.role),
      provider: user.provider,
      status: user.status,
      isVerified: user.emailVerified,
      isUniversityVerified: user.isUniversityVerified,
      universityId: user.universityId,
      gender,   // ← sourced from Registry, not User
      lastLogin: user.lastLogin,
      createdAt: user.createdAt,
    };
  },

  // ─── Private Helpers ────────────────────────────────────────────────────────
  _buildDeviceEntry(device) {
    if (!device) return null;
    const userAgent = device.userAgent || null;
    const deviceId = device.deviceId || null;
    if (!userAgent && !deviceId) return null;
    return { deviceId, userAgent, lastActive: new Date() };
  },

  _recordDevice(user, deviceEntry) {
    if (!deviceEntry) return;
    user.devices = user.devices || [];
    const existing = user.devices.find((item) => {
      if (deviceEntry.deviceId) return item.deviceId === deviceEntry.deviceId;
      return item.userAgent === deviceEntry.userAgent;
    });
    if (existing) {
      existing.lastActive = new Date();
    } else {
      user.devices.push(deviceEntry);
    }
  },

  _issueTokens(user) {
    const userId = user._id ? user._id.toString() : user.id;
    const accessToken = tokenService.generateAccessToken({ id: userId, role: user.role });
    const refreshToken = tokenService.generateRefreshToken({ id: userId });
    return { accessToken, refreshToken };
  },

  async _saveRefreshTokenDoc({ userId, rawRefreshToken, family, device, ip }) {
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days
    await RefreshToken.create({
      userId,
      tokenHash: hashToken(rawRefreshToken),
      family,
      device,
      ip,
      expiresAt,
    });
  },

  async _formatUser(user) {
    return {
      id: user._id,
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      photo: user.photo,
      photoPublicId: user.photoPublicId,
      displayName: user.displayName,
      phone: user.phone,
      department: user.department,
      bio: user.bio,
      skills: user.skills,
      preferredLanguage: user.preferredLanguage,
      fullName: user.fullName || user.name,
      role: user.role,
      permissions: await getCachedPermissions(user.role),
      isVerified: user.emailVerified,
      isUniversityVerified: user.isUniversityVerified,
      universityId: user.universityId,
      provider: user.provider,
    };
  },
};

export default authService;