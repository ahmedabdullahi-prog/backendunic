// import User from "../model/User.js";
// import UniversityStudent from "../model/UniversityStudent.js";
// import AuditLog from "../model/AuditLog.js";
// import bcrypt from "bcryptjs";
// import jwt from "jsonwebtoken";
// import multer from "multer";
// import path from "path";
// import fs from "fs";
// import { JWT_SECRET } from "../config/config.js";
// import axios from "axios";
// import { notifyUserCreated, notifyUserLogin, notifyStudentVerified } from "../services/notificationService.js";
// import {
//   sendVerificationCodeEmail,
//   sendPasswordResetEmail,
//   sendWelcomeEmail,
// } from "../services/emailService.js";
// import Teacher from "../model/Teacher.js";

// // ── FCM helpers ───────────────────────────────────────────────────────────────
// const publicFirebaseConfig = () => ({
//   apiKey:            process.env.FIREBASE_API_KEY            || null,
//   authDomain:        process.env.FIREBASE_AUTH_DOMAIN        || null,
//   projectId:         process.env.FIREBASE_PROJECT_ID         || null,
//   storageBucket:     process.env.FIREBASE_STORAGE_BUCKET     || null,
//   messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || null,
//   appId:             process.env.FIREBASE_APP_ID             || null,
// });

// const verifyCaptcha = async (token) => {
//   try {
//     const res = await axios.post(
//       "https://www.google.com/recaptcha/api/siteverify",
//       null,
//       {
//         params: { secret: process.env.RECAPTCHA_SECRET_KEY, response: token },
//         timeout: 5000,
//       }
//     );
//     return res.data.success;
//   } catch (err) {
//     console.warn("CAPTCHA check failed (network), skipping:", err.message);
//     return true;
//   }
// };

// // ── Email sends are delegated to the central emailService ────────────────────
// // No local transporter — see Backend/services/emailService.js

// const generateVerificationCode = () => {
//   return String(100000 + Math.floor(Math.random() * 900000));
// };

// export const generateToken = (id) =>
//   jwt.sign({ id }, JWT_SECRET, { expiresIn: "30d" });

// const formatAssetUrl = (value) => {
//   if (!value) return null;
//   if (/^(https?:)?\/\//i.test(value) || value.startsWith("/")) return value;
//   return `/${value.replace(/^\/+/, "")}`;
// };

// const formatUserResponse = (user) => ({
//   _id: user._id,
//   name: user.fullName || user.name,
//   fullName: user.fullName || user.name,
//   email: user.email,
//   role: user.role,
//   photo: formatAssetUrl(user.avatar || user.photo),
//   avatar: formatAssetUrl(user.avatar || user.photo),
//   isVerified: user.isVerified || user.emailVerified,
//   emailVerified: user.emailVerified || user.isVerified,
//   accountStatus: user.accountStatus || user.status || "active",
//   universityId: user.studentId || user.universityId || null,
//   studentId: user.studentId || user.universityId || null,
//   isUniversityVerified: Boolean(user.isUniversityVerified || user.universityVerified),
//   universityVerified: Boolean(user.universityVerified || user.isUniversityVerified),
//   gender: user.gender ?? null,
//   lastLogin: user.lastLogin || null,
// });

// const normalizeUniversityId = (id) =>
//   String(id || "")
//     .trim()
//     .toUpperCase();

// // ─────────────────────────────────────────────────────────────────────────────
// // TWO-STEP VERIFICATION: Step 1 - Check if University ID exists and is available
// // ─────────────────────────────────────────────────────────────────────────────
// const findVerificationRecord = async (universityId) => {
//   const studentRecord = await UniversityStudent.findOne({ universityId });
//   if (studentRecord) {
//     return { record: studentRecord, accountType: "student" };
//   }

//   const teacherRecord = await Teacher.findOne({ universityId });
//   if (teacherRecord) {
//     return { record: teacherRecord, accountType: "teacher" };
//   }

//   return { record: null, accountType: null };
// };

// export const checkUniversityId = async (req, res) => {
//   try {
//     const { universityId: rawId } = req.body;

//     if (!req.user) {
//       return res.status(401).json({ message: "Not authorized", code: "error_not_authorized" });
//     }

//     if (!rawId || !String(rawId).trim()) {
//       return res.status(400).json({
//         message: "University ID is required",
//         code: "error_university_id_required"
//       });
//     }

//     const universityId = normalizeUniversityId(rawId);
//     const user = await User.findById(req.user._id);

//     if (!user) {
//       return res.status(404).json({
//         message: "User not found",
//         code: "error_user_not_found"
//       });
//     }

//     // Already verified
//     if (user.isUniversityVerified) {
//       return res.status(400).json({
//         message: "Your account is already verified with a university ID",
//         code: "error_already_verified",
//       });
//     }

//     // Check student records first, then teacher records
//     const { record, accountType } = await findVerificationRecord(universityId);

//     if (!record) {
//       // Log failed attempt
//       await AuditLog.create({
//         userId: user._id,
//         action: "university_verification_attempt",
//         details: {
//           universityId,
//           status: "id_not_found",
//           timestamp: new Date(),
//         },
//         performedBy: user._id,
//       });

//       return res.status(404).json({
//         message: "University ID not found in our records",
//         code: "error_id_not_found"
//       });
//     }

//     // Check if already claimed
//     if (record.isClaimed) {
//       await AuditLog.create({
//         userId: user._id,
//         action: "university_verification_attempt",
//         details: {
//           universityId,
//           accountType,
//           status: "id_already_claimed",
//           timestamp: new Date(),
//         },
//         performedBy: user._id,
//       });

//       return res.status(409).json({
//         message: "This university ID is already linked to another account",
//         code: "error_id_already_claimed",
//       });
//     }

//     // Step 1 successful - proceed to confirmation
//     res.status(200).json({
//       message: "University ID found. Please proceed to confirmation.",
//       code: "success_id_found",
//       // Don't expose full student/teacher record - only confirm it exists,
//       // and tell the client which kind of account this is so the UI can
//       // show the right badge before step 2.
//       confirmation_required: true,
//       accountType, // "student" | "teacher"
//     });
//   } catch (err) {
//     console.error("checkUniversityId error:", err);
//     res.status(500).json({
//       message: "Server error",
//       code: "error_server_error",
//       errorDetails: err.message
//     });
//   }
// };

// // ─────────────────────────────────────────────────────────────────────────────
// // TWO-STEP VERIFICATION: Step 2 - Confirm with Full Name and Password
// // ─────────────────────────────────────────────────────────────────────────────
// export const confirmUniversityId = async (req, res) => {
//   try {
//     const { universityId: rawId, fullName, password } = req.body;

//     if (!req.user) {
//       return res.status(401).json({
//         message: "Not authorized",
//       });
//     }

//     if (!rawId || !fullName || !password) {
//       return res.status(400).json({
//         message: "All fields are required",
//       });
//     }

//     const universityId = normalizeUniversityId(rawId);

//     // Find record FIRST
//     let record = await UniversityStudent
//       .findOne({ universityId })
//       .select("+password");

//     let accountType = "student";

//     if (!record) {
//       record = await Teacher
//         .findOne({ universityId })
//         .select("+password");

//       accountType = "teacher";
//     }

//     if (!record) {
//       return res.status(404).json({
//         message: "University ID not found",
//       });
//     }

//     // Verify name
//     const recordName = record.fullName.trim().toLowerCase();

//     if (recordName !== fullName.trim().toLowerCase()) {
//       return res.status(401).json({
//         message: "Full name does not match",
//       });
//     }

//     // Verify university database password
//     const passwordMatch = await bcrypt.compare(
//       password,
//       record.password
//     );

//     if (!passwordMatch) {
//       return res.status(401).json({
//         message: "University password incorrect",
//       });
//     }

//     // Logged-in system user
//     const user = await User.findById(req.user._id);

//     record.emailLinked = user.email;
//     record.email = user.email;
//     record.isClaimed = true;
//     record.claimedAt = new Date();

//     if (accountType === "teacher") {
//       record.userId = user._id;
//       user.teacherId = record._id;
//       user.role = "teacher";
//     } else {
//       user.universityStudentId = record._id;
//       user.semester = record.semester;
//       user.gender = record.gender;
//     }

//     user.universityId = universityId;
//     user.department = record.department;
//     user.isUniversityVerified = true;

//     await record.save();
//     await user.save();

//     return res.status(200).json({
//       message: "University verification successful",
//       accountType,
//       user,
//     });

//   } catch (err) {
//     console.error(err);
//     return res.status(500).json({
//       message: "Server error",
//     });
//   }
// };

// // ─────────────────────────────────────────────────────────────────────────────
// // FCM (Web Push) token storage
// // ─────────────────────────────────────────────────────────────────────────────
// export const saveFcmToken = async (req, res) => {
//   try {
//     const { token } = req.body;
//     if (!token || typeof token !== "string" || token.length < 20) {
//       return res.status(400).json({ message: "Invalid token" });
//     }

//     const user = await User.findById(req.user._id).select("+fcmTokens");
//     if (!user) return res.status(404).json({ message: "User not found" });

//     const cleaned = token.trim();
//     const existing = new Set([...(user.fcmTokens ?? [])]);
//     existing.add(cleaned);

//     // Keep list bounded to avoid unbounded growth
//     user.fcmTokens = [...existing].slice(-10);
//     await user.save();

//     res.json({ success: true });
//   } catch (err) {
//     res.status(500).json({ message: "Failed to save token" });
//   }
// };

// // Public config for the service worker (no secrets)
// export const getFirebaseConfig = async (_req, res) => {
//   res.json({ success: true, config: publicFirebaseConfig() });
// };
// // ─────────────────────────────────────────────────────────────────────────────
// // Middleware: Require University Verification
// // Blocks reservation actions until student verifies ID (admins bypass)
// // ─────────────────────────────────────────────────────────────────────────────
// export const requireUniversityVerification = (req, res, next) => {
//   if (!req.user) {
//     return res.status(401).json({ message: "Not authorized", code: "error_not_authorized" });
//   }

//   if (req.user.role === "admin") {
//     return next();
//   }

//   if (!req.user.isUniversityVerified) {
//     return res.status(403).json({
//       message: "You must verify your university ID before making reservations",
//       code: "error_university_not_verified",
//     });
//   }

//   return next();
// };

// // ─────────────────────────────────────────────────────────────────────────────
// // Registration and Authentication endpoints (keeping existing ones)
// // ─────────────────────────────────────────────────────────────────────────────

// export const registerUser = async (req, res) => {
//   try {
//     const { name, email, password, captchaToken } = req.body;
//     if (!name || !email || !password || !captchaToken) {
//       return res.status(400).json({ message: "Please provide all required fields and complete CAPTCHA." });
//     }

//     const isHuman = await verifyCaptcha(captchaToken);
//     if (!isHuman) return res.status(400).json({ message: "CAPTCHA failed" });

//     const normalizedEmail = email.trim().toLowerCase();

//     const existing = await User.findOne({ email: normalizedEmail });
//     if (existing) return res.status(400).json({ message: "Account already exists" });

//     const verificationCode = generateVerificationCode();
//     const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

//     const newUser = await User.create({
//       name,
//       email: normalizedEmail,
//       password,
//       verifyCode: verificationCode,
//       verifyCodeExpires: expiresAt,
//       isVerified: false,
//     });

//     try {
//       await sendVerificationCodeEmail(normalizedEmail, name, verificationCode, 15);
//     } catch (err) {
//       console.error("Verification email failed:", err.message);
//     }

//     res.status(201).json({ message: "Account created successfully. Please verify using the code sent to your email.", email: normalizedEmail });
//     notifyUserCreated(newUser).catch(console.error);
//   } catch (err) {
//     console.error("registerUser error:", err);
//     res.status(500).json({ message: "Server error", errorDetails: err.message });
//   }
// };

// export const loginUser = async (req, res) => {
//   try {
//     const { email, password } = req.body;

//     if (!email || !password) {
//       return res.status(400).json({ message: "Please provide all required fields" });
//     }

//     const user = await User.findOne({ email: email.trim().toLowerCase() }).select("+password +verifyCode +verifyCodeExpires +isVerified");
//     if (!user || !user.password) {
//       return res.status(400).json({ message: "Email and Password are incorrect." });
//     }

//     if (!user.isVerified) {
//       return res.status(403).json({ message: "Please verify your account with the code sent to your email." });
//     }

//     const accountStatus = user.accountStatus || user.status || "active";
//     if (accountStatus === "banned") {
//       return res.status(403).json({
//         message: "Your account has been banned. Contact support."
//       });
//     }

//     if (accountStatus === "suspended") {
//       return res.status(403).json({
//         message: "Your account has been suspended."
//       });
//     }

//     const isMatch = await bcrypt.compare(password, user.password);
//     if (!isMatch) {
//       return res.status(400).json({ message: "Email and Password are incorrect." });
//     }

//     user.lastLogin = new Date();
//     await user.save({ validateBeforeSave: false });
//     await AuditLog.create({
//       userId: user._id,
//       action: "user_logged_in",
//       details: { provider: user.provider || "local", lastLogin: user.lastLogin },
//       performedBy: null,
//     });
//     notifyUserLogin(user._id, { name: user.name }).catch(console.error);

//     const token = generateToken(user._id);
//     res.cookie("token", token, {
//       httpOnly: true,
//       secure: false,
//       sameSite: "lax",
//       maxAge: 30 * 24 * 60 * 60 * 1000,
//       path: "/",
//     });

//     res.status(200).json({
//       user: {
//         ...formatUserResponse(user),
//         token,
//       },
//     });
//   } catch (err) {
//     console.error("loginUser error:", err);
//     res.status(500).json({ message: "Server error", errorDetails: err.message });
//   }
// };

// export const logoutUser = async (req, res) => {
//   res.clearCookie("token", {
//     httpOnly: true,
//     secure: false,
//     sameSite: "lax",
//     path: "/",
//   });

//   res.clearCookie("token", {
//     httpOnly: true,
//     secure: process.env.NODE_ENV === "production",
//     sameSite: "none",
//     path: "/",
//   });

//   res.status(200).json({ message: "Logged out successfully" });
// };

// export const getCurrentUser = async (req, res) => {
//   if (!req.user) {
//     return res.status(401).json({ message: "Not authorized" });
//   }

//   res.status(200).json({
//     user: formatUserResponse(req.user),
//   });
// };

// export const verifyEmailCode = async (req, res) => {
//   try {
//     const { email, code } = req.body;
//     if (!email || !code) {
//       return res.status(400).json({ message: "Email and verification code are required." });
//     }

//     const user = await User.findOne({ email: email.trim().toLowerCase() }).select(
//       "+verifyCode +verifyCodeExpires +isVerified"
//     );
//     if (!user) {
//       return res.status(400).json({ message: "Invalid email or code." });
//     }
//     if (user.isVerified) {
//       return res.status(400).json({ message: "This account is already verified." });
//     }
//     if (!user.verifyCode || user.verifyCode !== code) {
//       return res.status(400).json({ message: "Invalid verification code." });
//     }
//     if (user.verifyCodeExpires && user.verifyCodeExpires < new Date()) {
//       return res.status(400).json({ message: "Verification code has expired. Please request a new one." });
//     }

//     user.isVerified = true;
//     user.verifyCode = undefined;
//     user.verifyCodeExpires = undefined;
//     await user.save();

//     await sendWelcomeEmail(normalizedEmail, name);

//     res.json({ message: "Your account has been verified. You can now log in." });
//   } catch (err) {
//     console.error("verifyEmailCode error:", err);
//     res.status(500).json({ message: "Server error", errorDetails: err.message });
//   }
// };

// export const resendVerificationCode = async (req, res) => {
//   try {
//     const { email } = req.body;
//     if (!email) {
//       return res.status(400).json({ message: "Email is required." });
//     }

//     const user = await User.findOne({ email: email.trim().toLowerCase() }).select(
//       "+verifyCode +verifyCodeExpires +isVerified"
//     );
//     if (!user) {
//       return res.status(400).json({ message: "Account not found." });
//     }
//     if (user.isVerified) {
//       return res.status(400).json({ message: "Account is already verified." });
//     }

//     const verificationCode = generateVerificationCode();
//     user.verifyCode = verificationCode;
//     user.verifyCodeExpires = new Date(Date.now() + 15 * 60 * 1000);
//     await user.save();

//     await sendVerificationCodeEmail(
//       user.email,
//       user.name || user.fullName || "Student",
//       verificationCode,
//       15
//     );

//     res.json({ message: "A new verification code has been sent to your email." });
//   } catch (err) {
//     console.error("resendVerificationCode error:", err);
//     res.status(500).json({ message: "Server error", errorDetails: err.message });
//   }
// };

// export const forgotPassword = async (req, res) => {
//   try {
//     const { email } = req.body;
//     if (!email) return res.status(400).json({ message: "Email is required." });

//     const user = await User.findOne({ email: email.trim().toLowerCase() });
//     if (!user) {
//       return res.json({ message: "If that email exists, a reset code was sent." });
//     }

//     const resetCode = String(100000 + Math.floor(Math.random() * 900000));
//     const resetExpires = new Date(Date.now() + 15 * 60 * 1000);

//     user.resetCode = resetCode;
//     user.resetCodeExpires = resetExpires;
//     await user.save();

//     await sendPasswordResetEmail(
//       user.email,
//       user.name || user.fullName || "Student",
//       resetCode
//     );

//     res.json({ message: "If that email exists, a reset code was sent." });
//   } catch (err) {
//     console.error("forgotPassword error:", err);
//     res.status(500).json({ message: "Server error" });
//   }
// };

// export const resetPassword = async (req, res) => {
//   try {
//     const { email, code, newPassword } = req.body;

//     if (!email || !code || !newPassword) {
//       return res.status(400).json({ message: "All fields are required." });
//     }
//     if (newPassword.length < 6) {
//       return res.status(400).json({ message: "Password must be at least 6 characters." });
//     }

//     const user = await User.findOne({ email: email.trim().toLowerCase() })
//       .select("+resetCode +resetCodeExpires +password");

//     if (!user || !user.resetCode || user.resetCode !== code) {
//       return res.status(400).json({ message: "Invalid or expired reset code." });
//     }
//     if (user.resetCodeExpires < new Date()) {
//       return res.status(400).json({ message: "Reset code has expired. Please request a new one." });
//     }

//     user.password = newPassword;
//     user.resetCode = undefined;
//     user.resetCodeExpires = undefined;
//     await user.save();

//     res.json({ message: "Password reset successfully. You can now log in." });
//   } catch (err) {
//     console.error("resetPassword error:", err);
//     res.status(500).json({ message: "Server error" });
//   }
// };

// export const updatePassword = async (req, res) => {
//   try {
//     const { currentPassword, newPassword } = req.body;

//     if (!currentPassword || !newPassword) {
//       return res.status(400).json({ message: "Both current and new password are required." });
//     }
//     if (newPassword.length < 6) {
//       return res.status(400).json({ message: "New password must be at least 6 characters." });
//     }

//     const user = await User.findById(req.user._id).select("+password");
//     if (!user) return res.status(404).json({ message: "User not found." });

//     const isMatch = await bcrypt.compare(currentPassword, user.password);
//     if (!isMatch) {
//       return res.status(401).json({ message: "Current password is incorrect." });
//     }

//     user.password = newPassword;
//     await user.save();

//     res.json({ message: "Password changed successfully." });
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ message: "Error changing password.", errorDetails: err.message });
//   }
// };

// // ─────────────────────────────────────────────────────────────────────────────
// // Profile Management
// // ─────────────────────────────────────────────────────────────────────────────

// const storage = multer.diskStorage({
//   destination: (req, file, cb) => {
//     const dir = "uploads/profiles";
//     if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
//     cb(null, dir);
//   },
//   filename: (req, file, cb) => {
//     const ext = path.extname(file.originalname).toLowerCase();
//     cb(null, `${req.user._id}_${Date.now()}${ext}`);
//   },
// });

// const fileFilter = (req, file, cb) => {
//   const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
//   if (allowed.includes(file.mimetype)) {
//     cb(null, true);
//   } else {
//     cb(new Error("Only JPG, PNG, and WEBP images are allowed."), false);
//   }
// };

// export const upload = multer({
//   storage,
//   fileFilter,
//   limits: { fileSize: 2 * 1024 * 1024 },
// });

// export const updateProfile = async (req, res) => {
//   try {
//     const { name, email } = req.body;

//     if (email) {
//       const conflict = await User.findOne({
//         email,
//         _id: { $ne: req.user._id },
//       });
//       if (conflict) {
//         return res.status(400).json({ message: "Email is already in use." });
//       }
//     }

//     const update = {};
//     if (name) update.name = name.trim();
//     if (email) update.email = email.trim().toLowerCase();

//     if (req.file) {
//       const current = await User.findById(req.user._id).select("photo");
//       if (current?.photo && current.photo.startsWith("uploads/")) {
//         fs.unlink(current.photo, () => { });
//       }
//       update.photo = req.file.path.replace(/\\/g, "/");
//     }

//     const user = await User.findByIdAndUpdate(
//       req.user._id,
//       update,
//       { returnDocument: 'after', runValidators: true }
//     ).select("-password");

//     res.json({ message: "Profile updated successfully.", user });
//   } catch (err) {
//     console.error(err);
//     if (err.code === "LIMIT_FILE_SIZE") {
//       return res.status(400).json({ message: "Photo must be under 2 MB." });
//     }
//     res.status(500).json({ message: "Error updating profile.", errorDetails: err.message });
//   }
// };

// // ─────────────────────────────────────────────────────────────────────────────
// // Admin endpoints
// // ─────────────────────────────────────────────────────────────────────────────

// export const getAllUsers = async (req, res) => {
//   try {
//     const users = await User.find({}).select("-password");
//     res.status(200).json({ users });
//   } catch (err) {
//     console.error("getAllUsers error:", err);
//     res.status(500).json({ message: "Server error", errorDetails: err.message });
//   }
// };

// export const updateUserRole = async (req, res) => {
//   try {
//     const { role } = req.body;
//     const userId = req.params.id;

//     if (!role || !["student", "admin"].includes(role)) {
//       return res.status(400).json({ message: "Role must be 'student' or 'admin'." });
//     }

//     const user = await User.findById(userId).select("-password");
//     if (!user) {
//       return res.status(404).json({ message: "User not found." });
//     }

//     user.role = role;
//     await user.save();

//     res.json({ message: "User role updated successfully.", user });
//   } catch (err) {
//     console.error("updateUserRole error:", err);
//     res.status(500).json({ message: "Server error", errorDetails: err.message });
//   }
// };

// export const deleteUser = async (req, res) => {
//   try {
//     const userId = req.params.id;

//     const user = await User.findById(userId);
//     if (!user) {
//       return res.status(404).json({ message: "User not found." });
//     }

//     if (user._id.toString() === req.user._id.toString()) {
//       return res.status(400).json({ message: "Cannot delete your own account." });
//     }

//     if (user.photo && user.photo.startsWith("uploads/")) {
//       fs.unlink(user.photo, () => { });
//     }

//     await User.findByIdAndDelete(userId);

//     res.json({ message: "User deleted successfully." });
//   } catch (err) {
//     console.error("deleteUser error:", err);
//     res.status(500).json({ message: "Server error", errorDetails: err.message });
//   }
// };