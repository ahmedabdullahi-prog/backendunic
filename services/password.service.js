import bcrypt from "bcryptjs";
import crypto from "crypto";
import PasswordResetToken from "../model/PasswordResetToken.js";
import User from "../model/User.js";
import { sendEmail } from "./emailService.js";
import AppError from "../utils/AppError.js";
import RefreshToken from "../model/RefreshToken.js";

const hashOTP = (otp) => crypto.createHash("sha256").update(String(otp)).digest("hex");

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
      return {
        sent: false,
        googleAccount: true,
        message: "This account uses Google Sign-In. Please continue using Google to access your account.",
      };
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

    await PasswordResetToken.deleteMany({ userId: user._id });

    await PasswordResetToken.create({
      userId: user._id,
      email: normalizedEmail,
      tokenHash: hashOTP(otp),
      expiresAt,
    });

    const clientUrl = process.env.CLIENT_URL || process.env.FRONTEND_URL || "https://unicores.site";
    const resetLink = `${clientUrl}/reset-password?email=${encodeURIComponent(normalizedEmail)}&code=${otp}`;

    const messageContent = `You requested a password reset.

Your 6-digit reset code is: ${otp}

Or click the link below:
${resetLink}

This code expires in 15 minutes.`;

    try {
      await sendEmail({
        to: normalizedEmail,
        subject: "Reset Password",
        user_name: user.name || "User",
        otp_code: otp,
        message: messageContent,
      });
    } catch (err) {
      console.error("[forgotPassword] Email send failed:", err?.message || err);
      console.warn(`[forgotPassword] Reset code for ${normalizedEmail}: ${otp}`);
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
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) throw new AppError("User not found.", 404);

    const tokenDoc = await PasswordResetToken.findOne({
      email: normalizedEmail,
      tokenHash: hashOTP(submittedOTP),
    });

    if (!tokenDoc) {
      throw new AppError("Invalid or expired reset code.", 400);
    }

    if (new Date() > tokenDoc.expiresAt) {
      await PasswordResetToken.deleteOne({ _id: tokenDoc._id });
      throw new AppError("Reset code has expired.", 400);
    }

    user.password = newPassword;
    await user.save();

    await PasswordResetToken.deleteMany({ userId: user._id });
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
