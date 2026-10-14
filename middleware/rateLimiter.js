import rateLimit from "express-rate-limit";
import { getRateLimitIpKey } from "../utils/rateLimitIp.js";

const ipKey = (req) => getRateLimitIpKey(req);

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Limit each IP to 5 login requests per window
  message: {
    success: false,
    message: "Too many login attempts. Please try again after 15 minutes.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
});

export const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 3, // Limit each IP to 3 registration requests per window
  message: {
    success: false,
    message: "Too many registration attempts. Please try again after 15 minutes.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
});

export const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // Limit each IP to 3 password reset requests per window
  message: {
    success: false,
    message: "Too many password reset attempts. Please try again after an hour.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
});

export const verificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: {
    success: false,
    message: "Too many verification attempts. Please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
});

export const examLaunchTokenIssueLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  message: {
    success: false,
    message: "Too many exam launch requests. Please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
});

export const examLaunchTokenIssueUserLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  keyGenerator: (req) =>
    req.user?._id?.toString() || req.user?.id?.toString() || ipKey(req),
  message: {
    success: false,
    message: "Too many exam launch requests. Please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

export const examLaunchTokenRedeemLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: {
    success: false,
    message: "Too many exam launch attempts. Please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
});

export const examTokenValidationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: {
    success: false,
    message: "Too many exam-token attempts. Please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
});

export const examCodeRunLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: (req) =>
    `${req.user?._id?.toString() || req.user?.id?.toString() || "anonymous"}:${ipKey(req)}`,
  message: {
    success: false,
    message: "Too many code runs. Please wait a moment before trying again.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

export const examProctorHeartbeatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: (req) =>
    `${req.user?._id?.toString() || req.user?.id?.toString() || "anonymous"}:${ipKey(req)}`,
  message: {
    success: false,
    message: "Too many proctoring updates. Please wait before trying again.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});
