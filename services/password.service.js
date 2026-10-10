import bcrypt from "bcryptjs";
import crypto from "crypto";
import PasswordResetToken from "../model/PasswordResetToken.js";
import User from "../model/User.js";
import { sendPasswordResetEmail } from "./emailService.js";
import AppError from "../utils/AppError.js";
import RefreshToken from "../model/RefreshToken.js";
import { resolveFrontendUrl } from "../utils/googleAuthConfig.js";

const MAX_RESET_CODE_ATTEMPTS = 5;
const RESET_CODE_TTL_MS = 15 * 60 * 1000;

const invalidResetCode = () =>
  new AppError("Invalid or expired reset code.", 400);

export const passwordService = {
  validateStrength(password) {
    const regex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#])[A-Za-z\d@$!%*?&#]{8,}$/;
    return regex.test(password);
  },

  async hashPassword(password) {
    return bcrypt.hash(password, 12);
  },

  async comparePassword(password, hash) {
    return bcrypt.compare(password, hash);
  },

  async forgotPassword(email) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      // Silent return to prevent email enumeration
      return { sent: false };
    }

    if (user.provider === "google" || user.googleId) {
      return { sent: false };
    }

    const otp = crypto.randomInt(100000, 1_000_000).toString();
    const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MS);

    await PasswordResetToken.deleteMany({ userId: user._id });

    await PasswordResetToken.create({
      userId: user._id,
      email: normalizedEmail,
      tokenHash: await bcrypt.hash(otp, 12),
      expiresAt,
    });

    const resetUrl = new URL("/forgot-password", resolveFrontendUrl(process.env));
    resetUrl.hash = new URLSearchParams({
      email: normalizedEmail,
      code: otp,
    }).toString();

    try {
      const delivery = await sendPasswordResetEmail(
        normalizedEmail,
        user.name || "User",
        otp,
        resetUrl.toString()
      );
      if (delivery?.skipped) {
        await PasswordResetToken.deleteMany({ userId: user._id });
        console.warn("[forgotPassword] Email delivery skipped because SMTP is not configured.");
        return { sent: false };
      }
    } catch (err) {
      await PasswordResetToken.deleteMany({ userId: user._id });
      console.error(`[forgotPassword] Email send failed (code: ${err?.code || "unknown"}).`);
      return { sent: false };
    }

    return { sent: true };
  },

  async resetPassword(email, otp, newPassword) {
    if (!this.validateStrength(newPassword)) {
      throw new AppError(
        "Password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character.",
        400
      );
    }

    const normalizedEmail = email.trim().toLowerCase();
    const submittedOTP = String(otp).trim();
    if (!/^\d{6}$/u.test(submittedOTP)) throw invalidResetCode();

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) throw invalidResetCode();

    const tokenDoc = await PasswordResetToken.findOne({ email: normalizedEmail });
    if (!tokenDoc) throw invalidResetCode();

    const now = new Date();
    if (now >= tokenDoc.expiresAt) {
      await PasswordResetToken.deleteOne({ _id: tokenDoc._id });
      throw invalidResetCode();
    }

    if (tokenDoc.attempts >= MAX_RESET_CODE_ATTEMPTS) throw invalidResetCode();

    const matches = await bcrypt.compare(submittedOTP, tokenDoc.tokenHash);

    if (!matches) {
      await PasswordResetToken.updateOne(
        { _id: tokenDoc._id, attempts: { $lt: MAX_RESET_CODE_ATTEMPTS }, expiresAt: { $gt: now } },
        { $inc: { attempts: 1 } }
      );
      throw invalidResetCode();
    }

    const consumed = await PasswordResetToken.deleteOne({
      _id: tokenDoc._id,
      tokenHash: tokenDoc.tokenHash,
      attempts: { $lt: MAX_RESET_CODE_ATTEMPTS },
      expiresAt: { $gt: now },
    });
    if (consumed.deletedCount !== 1) throw invalidResetCode();

    user.password = newPassword;
    await user.save();

    await RefreshToken.deleteMany({ userId: user._id });

    return true;
  },

  async updatePassword(userId, currentPassword, newPassword) {
    if (!this.validateStrength(newPassword)) {
      throw new AppError(
        "Password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character.",
        400
      );
    }

    const user = await User.findById(userId).select("+password");
    if (!user) throw new AppError("User not found.", 404);

    const isMatch = await this.comparePassword(currentPassword, user.password);
    if (!isMatch) throw new AppError("Incorrect current password.", 400);

    user.password = newPassword;
    await user.save();

    await RefreshToken.deleteMany({ userId: user._id });
    return true;
  },
};

export default passwordService;
