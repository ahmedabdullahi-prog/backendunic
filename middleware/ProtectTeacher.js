import jwt from "jsonwebtoken";
import Teacher from "../model/Teacher.js";
import { JWT_SECRET } from "../config/config.js";
import { logAuthDiagnostic } from "../utils/authDiagnostics.js";

export const protectTeacher = async (req, res, next) => {
  let token;

  const bearerToken = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (bearerToken) token = bearerToken;

  // Then check cookies using the same auth cookie names as the main app.
  if (!token && req.cookies?.accessToken) {
    token = req.cookies.accessToken;
  }
  if (!token && req.cookies?.token) {
    token = req.cookies.token;
  }

  if (!token) {
    logAuthDiagnostic({
      req,
      middleware: "protectTeacher",
      outcome: "rejected",
      reason: "MISSING_ACCESS_TOKEN",
    });
    return res.status(401).json({ message: "Not authorized, no token" });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    // Look up in Teacher collection using userId (since decoded.id is the User ID)
    const teacher = await Teacher.findOne({ userId: decoded.id }).select("-password");

    if (!teacher) {
      logAuthDiagnostic({
        req,
        middleware: "protectTeacher",
        outcome: "rejected",
        reason: "USER_NOT_TEACHER",
      });
      return res.status(401).json({ message: "Not authorized, teacher not found" });
    }

    if (teacher.status === "inactive") {
      logAuthDiagnostic({
        req,
        middleware: "protectTeacher",
        outcome: "rejected",
        reason: "TEACHER_ACCOUNT_INACTIVE",
      });
      return res.status(403).json({ message: "Teacher account is inactive" });
    }

    // Attach teacher to req.user so controllers work with req.user._id
    req.user = teacher;
    logAuthDiagnostic({
      req,
      middleware: "protectTeacher",
      outcome: "accepted",
      reason: "ACCESS_TOKEN_VALID",
    });
    return next();
  } catch (error) {
    logAuthDiagnostic({
      req,
      middleware: "protectTeacher",
      outcome: "rejected",
      reason: error?.name === "TokenExpiredError" ? "ACCESS_TOKEN_EXPIRED" : "ACCESS_TOKEN_REJECTED",
    });
    return res.status(401).json({ message: "Not authorized, token failed" });
  }
};