import jwt from "jsonwebtoken";

const isProduction = process.env.NODE_ENV === "production" || process.env.RENDER === "true" || process.env.VERCEL === "1";
const JWT_SECRET = process.env.JWT_SECRET?.trim();
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET?.trim();

if (!JWT_SECRET || !JWT_REFRESH_SECRET) {
  if (isProduction) {
    throw new Error("JWT secrets must be configured in production.");
  }
}

const ACCESS_SECRET = JWT_SECRET;
const REFRESH_SECRET = JWT_REFRESH_SECRET;

export const tokenService = {
  /**
   * Generate short-lived Access Token (15 minutes)
   */
  generateAccessToken(payload) {
    return jwt.sign(payload, ACCESS_SECRET, { expiresIn: "2h" });
  },

  /**
   * Generate long-lived Refresh Token (30 days)
   */
  generateRefreshToken(payload) {
    return jwt.sign(payload, REFRESH_SECRET, { expiresIn: "30d" });
  },

  /**
   * Verify Access Token
   */
  verifyAccessToken(token) {
    try {
      return jwt.verify(token, ACCESS_SECRET);
    } catch (error) {
      return null;
    }
  },

  /**
   * Verify Refresh Token
   */
  verifyRefreshToken(token) {
    try {
      return jwt.verify(token, REFRESH_SECRET);
    } catch (error) {
      return null;
    }
  },
};

export default tokenService;
