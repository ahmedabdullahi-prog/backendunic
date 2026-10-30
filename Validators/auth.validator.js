import { z } from "zod";
import { isValidUsername, normalizeUsername } from "../utils/username.js";

// Password strength regex: minimum 8 characters, at least 1 uppercase, 1 lowercase, 1 number, 1 special character
const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#])[A-Za-z\d@$!%*?&#]{8,}$/;

const strongPassword = z.string()
  .min(8, "Password must be at least 8 characters long")
  .regex(
    passwordRegex,
    "Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character"
  );

export const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required"),
  username: z.string().trim().max(41).optional().refine(
    (value) => !value || isValidUsername(normalizeUsername(value)),
    "Username must be 2–40 letters, numbers, periods, or underscores."
  ),
  email: z.string().trim().email("Invalid email address"),
  password: strongPassword,
  confirmPassword: z.string().optional(),
  deviceId: z.string().optional(),
  turnstileToken: z.string().optional(),
}).refine((data) => !data.confirmPassword || data.password === data.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"],
});

export const loginSchema = z.object({
  email: z.string().trim().min(1, "Email, username, or University Librarian ID is required"),
  username: z.string().trim().optional(),
  librarianId: z.string().trim().optional(),
  password: z.string().min(1, "Password is required"),
  deviceId: z.string().optional(),
  turnstileToken: z.string().optional(),
});

export const googleAuthSchema = z.object({
  credential: z.string().min(1, "Google credential (ID token) is required"),
  deviceId: z.string().optional(),
});

export const verifyEmailSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  code: z.string().length(6, "Verification code must be exactly 6 digits").regex(/^\d+$/, "Verification code must contain only numbers"),
});

export const resendCodeSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  turnstileToken: z.string().optional(),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  code: z.string().length(6, "Reset code must be exactly 6 digits").regex(/^\d+$/, "Reset code must contain only numbers"),
  newPassword: strongPassword,
});

export const updatePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: strongPassword,
});

export const checkUniversityIdSchema = z.object({
  universityId: z.string().trim().min(1, "University ID is required"),
});

export const confirmUniversityIdSchema = z.object({
  universityId: z.string().trim().min(1, "University ID is required"),
  fullName: z.string().trim().min(1, "Full name is required"),
  registryPassword: z.string().min(1, "Registry password is required"),
});
