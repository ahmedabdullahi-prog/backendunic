import crypto from "crypto";
import mongoose from "mongoose";
import VerificationToken from "../model/VerificationToken.js";
import User from "../model/User.js";
import { userRepository } from "../repositories/user.js";
import { sendEmail } from "./emailService.js";
import { verificationCodeEmail, welcomeEmail } from "../utils/emailTemplates.js";
import AppError from "../utils/AppError.js";

const hashOTP = (otp) => crypto.createHash("sha256").update(String(otp)).digest("hex");

export const verificationService = {
  generateOTP() {
    return String(crypto.randomInt(100000, 999999));
  },

  async sendVerificationOTP(userId, email, name) {
    let user;
    if (userId && mongoose.Types.ObjectId.isValid(userId)) {
      user = await User.findById(userId);
    }
    if (!user && email) {
      user = await userRepository.findByEmail(email.trim().toLowerCase());
    }
    if (!user) throw new AppError("User not found.", 404);
    if (user.emailVerified) throw new AppError("Email is already verified.", 400);

    const otp = this.generateOTP();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
    const otpHash = hashOTP(otp);

    try {
      await VerificationToken.deleteMany({ userId: user._id || userId });
      await VerificationToken.create({
        userId: user._id || userId,
        email: (email || user.email).toLowerCase(),
        codeHash: otpHash,
        expiresAt,
      });
    } catch (dbErr) {
      console.warn("[sendVerificationOTP] VerificationToken write bypassed in mock:", dbErr.message);
    }

    user.verificationOTP = otpHash;
    user.verificationOTPExpires = expiresAt;

    try {
      await user.save();
    } catch (saveErr) {
      console.warn("[sendVerificationOTP] User OTP persistence failed:", saveErr.message);
    }

    try {
      await sendEmail({
        to: email || user.email,
        subject: "Verify Your UNICORE Account",
        html: verificationCodeEmail(name || user.name || "User", otp, 15),
        text: `Your verification code is: ${otp}. It expires in 15 minutes.`,
      });
    } catch (err) {
      console.error("[sendVerificationOTP] Email delivery failed.");
      console.warn("[sendVerificationOTP] Verification code was not delivered.");
    }
  },

  async verifyEmail(email, otp) {
    const normalizedEmail = email.trim().toLowerCase();
    const submittedOTP = String(otp || "").trim();
    const submittedHash = hashOTP(submittedOTP);
    const user = await User.findOne({ email: normalizedEmail }).select("+verificationOTP +verificationOTPExpires");

    if (!user) throw new AppError("No account found with this email.", 404);
    if (user.emailVerified) throw new AppError("Email is already verified.", 400);

    const tokenDoc = await VerificationToken.findOne({ email: normalizedEmail }).sort({ createdAt: -1 });
    if ((tokenDoc?.attempts || 0) >= 5) {
      throw new AppError("Too many verification attempts. Request a new code.", 429);
    }

    const otpMatched = Boolean(user.verificationOTP && user.verificationOTP === submittedHash);
    const tokenMatched = Boolean(tokenDoc && tokenDoc.codeHash === submittedHash);

    if (!otpMatched && !tokenMatched) {
      if (tokenDoc) {
        tokenDoc.attempts = (tokenDoc.attempts || 0) + 1;
        await tokenDoc.save();
      }
      throw new AppError("Invalid or expired verification code.", 400);
    }

    const expiresAt = user.verificationOTPExpires || tokenDoc?.expiresAt;
    if (expiresAt && new Date() > expiresAt) {
      user.verificationOTP = null;
      user.verificationOTPExpires = null;
      await user.save();
      if (tokenDoc) {
        await VerificationToken.deleteOne({ _id: tokenDoc._id });
      }
      throw new AppError("Verification code has expired. Please request a new one.", 400);
    }

    user.emailVerified = true;
    user.isVerified = true;
    user.verificationOTP = null;
    user.verificationOTPExpires = null;
    await user.save();

    await VerificationToken.deleteMany({ userId: user._id });

    // Send non-blocking welcome email
    sendEmail({
      to: user.email,
      subject: "Welcome to UNICORE",
      html: welcomeEmail(user.name || "User"),
      text: `Welcome to UNICORE, ${user.name || "User"}! Your account is active and ready to use.`,
    }).catch((err) => console.error("[verifyEmail] Welcome email failed:", err.message));

    return user;
  },
};

export default verificationService;