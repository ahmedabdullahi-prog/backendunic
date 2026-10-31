import crypto from "crypto";
import { tokenService } from "../services/token.service.js";
import { userRepository } from "../repositories/user.js";
import AppError from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import { clearAuthCookies, getAuthCookieOptions } from "../utils/cookies.js";
import { logAuthDiagnostic } from "../utils/authDiagnostics.js";

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

// Role hierarchy definition
const ROLE_HIERARCHY = {
  "guest": 1,
  "student": 2,
  "teacher": 3,
  "librarian": 4,
  "admin": 5,
};

/**
 * Authentication Middleware: Verifies the JWT access token
 */
export const protect = catchAsync(async (req, res, next) => {
    const bearerToken = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const accessToken = bearerToken || req.cookies?.accessToken;

    if (!accessToken) {
        logAuthDiagnostic({
            req,
            middleware: "protect",
            outcome: "rejected",
            reason: "MISSING_ACCESS_TOKEN",
        });
        throw new AppError("You are not logged in.", 401);
    }

    const decoded = tokenService.verifyAccessToken(accessToken);

    if (!decoded) {
        logAuthDiagnostic({
            req,
            middleware: "protect",
            outcome: "rejected",
            reason: "ACCESS_TOKEN_REJECTED",
        });
        throw new AppError("Access token expired.", 401);
    }

    const user = await userRepository.findById(decoded.id);

    if (!user) {
        logAuthDiagnostic({
            req,
            middleware: "protect",
            outcome: "rejected",
            reason: "USER_NOT_FOUND",
        });
        throw new AppError("User not found.", 401);
    }

    if (user.status !== "active") {
        logAuthDiagnostic({
            req,
            middleware: "protect",
            outcome: "rejected",
            reason: "ACCOUNT_NOT_ACTIVE",
        });
        throw new AppError(`Account is ${user.status}`, 403);
    }
    req.user = user;
    req.user = user;

    if (/\/(?:api\/v1\/)?(?:exams|teacher)(?:\/|$)/i.test(req.originalUrl || "")) {
        logAuthDiagnostic({
            req,
            middleware: "protect",
            outcome: "accepted",
            reason: "ACCESS_TOKEN_VALID",
        });
    }

    next();
});

/**
 * Role-Based Access Control (RBAC) Middleware
 * Enforces minimum role requirement based on role hierarchy
 */
export const authorize = (minRole) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError("User not authenticated", 401));
    }

    const userRoleWeight = ROLE_HIERARCHY[req.user.role] || 0;
    const requiredRoleWeight = ROLE_HIERARCHY[minRole] || 0;

    if (userRoleWeight < requiredRoleWeight) {
      return next(new AppError("You do not have permission to perform this action.", 403));
    }

    next();
  };
};

/**
 * Ownership Middleware Helper
 * Ensures that the logged-in user is the owner of the resource OR has a higher administrative role.
 * @param {Function} getResourceId - Function to extract resource owner ID from request
 */
export const checkOwnership = (getResourceId) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError("User not authenticated", 401));
    }

    // Admin users bypass ownership checks
    if (req.user.role === "admin") {
      return next();
    }

    const resourceOwnerId = getResourceId(req).toString();
    const loggedInUserId = req.user.id.toString();

    if (resourceOwnerId !== loggedInUserId) {
      return next(new AppError("You do not own this resource.", 403));
    }

    next();
  };
};