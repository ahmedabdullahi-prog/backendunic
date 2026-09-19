import crypto from "crypto";
import { sendVerificationCodeEmail } from "../emails/verification.email.js";
import User from "../models/User.js";

export const verificationService = {
  // Generate OTP
  generateCode() {
    return String(100000 + Math.floor(Math.random() * 900000));
  },

  // Send verification code
  async sendCode(user) {
    const code = this.generateCode();

    const expires = new Date(Date.now() + 15 * 60 * 1000);

    await User.findByIdAndUpdate(user._id, {
      verifyCode: code,
      verifyCodeExpires: expires,
    });

    await sendVerificationCodeEmail(
      user.email,
      user.name,
      code,
      15
    );

    return true;
  },

  // Verify code
  async verifyCode(email, code) {
    const user = await User.findOne({
      email: email.toLowerCase(),
    }).select("+verifyCode +verifyCodeExpires");

    if (!user) throw new Error("User not found");

    if (user.isVerified) {
      throw new Error("Already verified");
    }

    if (user.verifyCode !== code) {
      throw new Error("Invalid code");
    }

    if (user.verifyCodeExpires < new Date()) {
      throw new Error("Code expired");
    }

    user.isVerified = true;
    user.verifyCode = undefined;
    user.verifyCodeExpires = undefined;

    await user.save();

    return user;
  },
};