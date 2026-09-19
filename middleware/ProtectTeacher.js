import jwt from "jsonwebtoken";
import Teacher from "../model/Teacher.js";
import { JWT_SECRET } from "../config/config.js";

export const protectTeacher = async (req, res, next) => {
  let token;

  // Check Authorization header first
  if (req.headers.authorization?.startsWith("Bearer")) {
    token = req.headers.authorization.split(" ")[1];
  }

  // Then check cookies using the same auth cookie names as the main app.
  if (!token && req.cookies?.accessToken) {
    token = req.cookies.accessToken;
  }
  if (!token && req.cookies?.token) {
    token = req.cookies.token;
  }

  if (!token) {
    return res.status(401).json({ message: "Not authorized, no token" });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    // Look up in Teacher collection using userId (since decoded.id is the User ID)
    const teacher = await Teacher.findOne({ userId: decoded.id }).select("-password");

    if (!teacher) {
      return res.status(401).json({ message: "Not authorized, teacher not found" });
    }

    if (teacher.status === "inactive") {
      return res.status(403).json({ message: "Teacher account is inactive" });
    }

    // Attach teacher to req.user so controllers work with req.user._id
    req.user = teacher;
    return next();
  } catch (error) {
    return res.status(401).json({ message: "Not authorized, token failed" });
  }
};