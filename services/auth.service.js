import crypto from "crypto";
import { OAuth2Client } from "google-auth-library";
import { userRepository } from "../repositories/user.js";
import { tokenService } from "./token.service.js";
import { verificationService } from "./verification.service.js";
import { passwordService } from "./password.service.js";
import { sendEmail } from "./emailService.js";
import RefreshToken from "../model/RefreshToken.js";
import User from "../model/User.js";
import Librarian from "../model/Librarian.js";
import { getCachedPermissions } from "../middleware/Rbac.js";
import { getSocketEmitter } from "../socket/socketEmitter.js";
import AppError from "../utils/AppError.js";
import Registry from "../model/Registry.js";
import { resolveUniversityVerification } from "../utils/universityVerification.js";
import {
  normalizeGoogleCredentialInput,
  resolveGoogleClientIds,
} from "../utils/googleAuthConfig.js";
import { normalizeUsername } from "../utils/username.js";

const hashToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

const isGoogleEmailVerified = (value) => {
  if (value === true) return true;
  if (typeof value === "string" && value.toLowerCase() === "true") return true;
  return false;
};

export const authService = {
  // ─── Register ──────────────────────────────────────────────────────────────
  async register({ name, username, email, password, device }) {
    const existing = await userRepository.findByEmail(email);
    if (existing) throw new AppError("An account with this email already exists.", 400);

    const normalizedUsername = normalizeUsername(username) || undefined;
    if (normalizedUsername && await User.findOne({ username: normalizedUsername })) {
      throw new AppError("That username is already in use.", 409);
    }

    if (!passwordService.validateStrength(password)) {
      throw new AppError(
        "Password must be at least 8 characters and include uppercase, lowercase, number, and special character.",
        400
      );
    }

    const deviceEntry = this._buildDeviceEntry(device);

    let user;
    try {
      user = await userRepository.create({
        name: name.trim(),
        username: normalizedUsername,
        email: email.trim().toLowerCase(),
        password,
        role: "guest",
        isVerified: false,
        isUniversityVerified: false,
        provider: "local",
        status: "active",
        devices: deviceEntry ? [deviceEntry] : [],
      });
    } catch (error) {
      if (error.code === 11000 && (error.keyPattern?.username || error.keyValue?.username)) {
        throw new AppError("That username is already in use.", 409);
      }
      throw error;
    }

    await verificationService.sendVerificationOTP(user._id, user.email, user.name);
    const socketEmitter = getSocketEmitter();
    if (socketEmitter?.emitDashboardStatsUpdated) {
      try {
        socketEmitter.emitDashboardStatsUpdated();
      } catch (socketErr) {
        console.warn("[Register] Dashboard stats emit skipped:", socketErr.message);
      }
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
    if (!user || user.emailVerified) {
      return true;
    }
    try {
      await verificationService.sendVerificationOTP(user._id, user.email, user.name);
    } catch (err) {
      console.error("[ResendVerification] Failed to send OTP:", err.message);
    }
    return true;
  },

  // ─── Login ──────────────────────────────────────────────────────────────────
  async login({ email, username, librarianId, password, device, ip }) {
    const identifier = String(librarianId || username || email || "").trim();
    const librarianIdentifier = identifier.toUpperCase().replace(/^L\s*(\d+)$/, "L $1");
    const librarianIds = /^L \d+$/.test(librarianIdentifier)
      ? [librarianIdentifier, librarianIdentifier.replace(/^L (\d+)$/, "L$1")]
      : [librarianIdentifier];
    const librarian = await Librarian.findOne({
      $or: [
        { librarianId: { $in: librarianIds } },
        { username: identifier.toLowerCase() },
        { email: identifier.toLowerCase() },
      ],
    }).lean();
    const user = librarian
      ? await User.findById(librarian.user).select("+password +refreshTokens")
      : await User.findOne({
        $or: [
          { email: identifier.toLowerCase() },
          { username: identifier.toLowerCase() },
        ],
      }).select("+password +refreshTokens");

    if (!user || user.provider !== "local") {
      throw new AppError("Invalid email or password.", 401);
    }

    const isPasswordCorrect = await passwordService.comparePassword(password, user.password);
    if (!isPasswordCorrect) throw new AppError("Invalid email or password.", 401);

    const librarianProfile = user.role === "librarian"
      ? librarian || await Librarian.findOne({ user: user._id }).lean()
      : null;
    if (librarianProfile && librarianProfile.status !== "active") {
      throw new AppError("Librarian account is inactive. Please contact an administrator.", 403);
    }

    if (user.role !== "librarian" && !user.emailVerified) {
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

  async findOrCreateGoogleUser({ googleId, email, name, photo, emailVerified }) {
    if (!isGoogleEmailVerified(emailVerified)) {
      throw new AppError("Google account email is not verified.", 400);
    }

    const normalizedEmail = email?.toLowerCase();
    if (!normalizedEmail || !googleId) {
      throw new AppError("Google account has no verified email.", 400);
    }

    let user = await User.findOne({ googleId });
    if (!user) {
      user = await User.findOne({ email: normalizedEmail });
    }

    if (!user) {
      return User.create({
        email: normalizedEmail,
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
    }

    if (user.googleId && user.googleId !== googleId) {
      throw new AppError("This email is already associated with a different Google account.", 409);
    }

    if (!user.googleId && user.provider === "local") {
      throw new AppError(
        "An account with this email already exists. Sign in with your email and password.",
        409
      );
    }

    user.googleId = user.googleId || googleId;
    user.emailVerified = true;
    user.isVerified = true;
    user.avatar = user.avatar || photo;
    user.photo = user.photo || photo;
    user.lastLogin = new Date();
    await user.save();
    return user;
  },

  // ─── Google Credential Auth (Google One Tap / GIS ID token) ─────────
  async loginWithGoogleCredential(credential, device, ip) {
    const normalizedCredential = normalizeGoogleCredentialInput(credential);
    if (!normalizedCredential?.token) {
      throw new AppError("Google credential is required.", 400);
    }

    const googleClientIds = resolveGoogleClientIds(process.env);
    if (!googleClientIds.length) {
      throw new AppError("Google authentication is not configured on this server.", 500);
    }

    let payload;
    let verificationError;
    const googleClient = new OAuth2Client(googleClientIds[0]);

    try {
      if (normalizedCredential.tokenType === "access_token") {
        const tokenInfo = await googleClient.getTokenInfo(normalizedCredential.token);
        const aud = tokenInfo.aud;
        if (!aud || !googleClientIds.includes(aud)) {
          throw new AppError("Google credential was issued for a different client.", 401);
        }
        payload = {
          sub: tokenInfo.sub,
          email: tokenInfo.email,
          email_verified: tokenInfo.email_verified,
          name: tokenInfo.email?.split("@")[0],
        };
      } else {
        const ticket = await googleClient.verifyIdToken({
          idToken: normalizedCredential.token,
          audience: googleClientIds,
        });
        payload = ticket.getPayload();
      }
    } catch (err) {
      verificationError = err;
    }

    if (!payload) {
      console.error("[GoogleAuth] Credential verification failed:", {
        tokenType: normalizedCredential.tokenType,
        message: verificationError?.message || "Unknown error",
      });
      if (verificationError instanceof AppError) throw verificationError;
      throw new AppError("Invalid Google credential token.", 401);
    }

    const email = payload.email?.toLowerCase();
    const googleId = payload.sub;
    const name = payload.name || payload.given_name || email?.split("@")[0] || "Google User";
    const photo = payload.picture;

    const user = await this.findOrCreateGoogleUser({
      googleId,
      email,
      name,
      photo,
      emailVerified: payload.email_verified,
    });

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
    const user = await User.findById(userId)
      .select("name fullName username email avatar photo photoPublicId displayName phone department bio skills preferredLanguage role status provider isUniversityVerified universityVerified universityId lastLogin createdAt emailVerified isVerified")
      .lean();
    if (!user) throw new AppError("User not found.", 404);
    const librarian = user.role === "librarian"
      ? await Librarian.findOne({ user: user._id }).select("librarianId status").lean()
      : null;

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
      username: user.username,
      phone: user.phone,
      department: user.department,
      bio: user.bio,
      skills: user.skills,
      preferredLanguage: user.preferredLanguage,
      fullName: user.fullName || user.name,
      role: user.role,
      librarianId: librarian?.librarianId || null,
      permissions: await getCachedPermissions(user.role),
      provider: user.provider,
      status: user.status,
      isVerified: user.emailVerified,
      isUniversityVerified: resolveUniversityVerification(user),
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
    const accessToken = tokenService.generateAccessToken({
      id: userId,
      role: user.role,
    });
    const refreshToken = tokenService.generateRefreshToken({
      id: userId,
    });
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
    const librarian = user.role === "librarian"
      ? await Librarian.findOne({ user: user._id }).select("librarianId status").lean()
      : null;
    return {
      id: user._id,
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      photo: user.photo,
      photoPublicId: user.photoPublicId,
      displayName: user.displayName,
      username: user.username,
      phone: user.phone,
      department: user.department,
      bio: user.bio,
      skills: user.skills,
      preferredLanguage: user.preferredLanguage,
      fullName: user.fullName || user.name,
      role: user.role,
      librarianId: librarian?.librarianId || null,
      permissions: await getCachedPermissions(user.role),
      isVerified: user.emailVerified,
      isUniversityVerified: resolveUniversityVerification(user),
      universityId: user.universityId,
      provider: user.provider,
    };
  },
};

export default authService;