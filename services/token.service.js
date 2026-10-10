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
const REFRESH_SECRET = JWT_REFRESH_SECRET || JWT_SECRET;
const SIGN_OPTIONS = { algorithm: "HS256" };
const VERIFY_OPTIONS = { algorithms: ["HS256"] };

export const ACCESS_TOKEN_EXPIRES_IN = "15m";
export const REFRESH_TOKEN_EXPIRES_IN = "30d";

const requireSecret = (secret, name) => {
  if (!secret) {
    throw new Error(`${name} is not configured.`);
  }
  return secret;
};

export const tokenService = {
  /**
   * Generate short-lived Access Token (15 minutes)
   */
  generateAccessToken(payload) {
    return jwt.sign(payload, requireSecret(ACCESS_SECRET, "JWT_SECRET"), {
      ...SIGN_OPTIONS,
      expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    });
  },

  /**
   * Generate long-lived Refresh Token (30 days)
   */
  generateRefreshToken(payload) {
    return jwt.sign(payload, requireSecret(REFRESH_SECRET, "JWT_REFRESH_SECRET"), {
      ...SIGN_OPTIONS,
      expiresIn: REFRESH_TOKEN_EXPIRES_IN,
    });
  },

  /**
   * Verify Access Token
   */
  verifyAccessToken(token) {
    try {
      return jwt.verify(token, requireSecret(ACCESS_SECRET, "JWT_SECRET"), VERIFY_OPTIONS);
    } catch {
      return null;
    }
  },

  /**
   * Verify Refresh Token
   */
  verifyRefreshToken(token) {
    try {
      return jwt.verify(token, requireSecret(REFRESH_SECRET, "JWT_REFRESH_SECRET"), VERIFY_OPTIONS);
    } catch {
      return null;
    }
  },
};

export default tokenService;
