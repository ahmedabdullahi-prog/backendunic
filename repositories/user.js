import User from "../model/User.js";

/**
 * User Repository — Database access ONLY.
 * No business logic here.
 */
export const userRepository = {
  /**
   * Create a new user
   */
  create: (data) => User.create(data),

  /**
   * Find user by email — for login: selects password + refreshTokens
   */
  findByEmail: (email) =>
    User.findOne({ email }).select("+password +refreshTokens"),

  /**
   * Find user by email with OTP fields — for email verification and password reset
   */
  findByEmailWithOTP: (email) =>
    User.findOne({ email }).select(
      "+password +refreshTokens +verificationOTP +verificationOTPExpires +passwordResetOTP +passwordResetOTPExpires"
    ),

  /**
   * Find user by ID (safe — no password returned)
   */
  findById: (id) => User.findById(id),

  /**
   * Find user by ID with refresh tokens
   */
  findByIdWithTokens: (id) =>
    User.findById(id).select("+refreshTokens"),

  /**
   * Update user document by ID
   */
  updateById: (id, data) =>
    User.findByIdAndUpdate(id, data, { returnDocument: "after" }),

  /**
   * Save an already-fetched user document
   */
  save: (user) => user.save(),

  /**
   * Push a new hashed refresh token to user's refreshTokens array
   */
  addRefreshToken: (userId, hashedToken) =>
    User.findByIdAndUpdate(userId, {
      $push: { refreshTokens: hashedToken },
    }),

  /**
   * Remove a specific hashed refresh token (logout)
   */
  removeRefreshToken: (userId, hashedToken) =>
    User.findByIdAndUpdate(userId, {
      $pull: { refreshTokens: hashedToken },
    }),
};