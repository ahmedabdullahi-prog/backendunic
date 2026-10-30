import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      index: true,
      lowercase: true,
      trim: true,
    },

    password: {
      type: String,
      select: false,
      required: function () {
        return this.provider === "local";
      },
    },

    provider: {
      type: String,
      enum: ["local", "google"],
      default: "local",
    },

    role: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      default: "guest",
    },
    librarianPreviousRole: {
      type: String,
      enum: ["student", "teacher", null],
      default: null,
      select: false,
    },

    status: {
      type: String,
      enum: ["active", "suspended", "banned", "pending"],
      default: "active",
    },

    accountStatus: {
      type: String,
      enum: ["active", "suspended", "banned", "pending"],
      default: "active",
    },

    isVerified: {
      type: Boolean,
      default: false,
    },

    // University link (IMPORTANT)
    isUniversityVerified: {
      type: Boolean,
      default: false,
    },
    universityId: {
      type: String,
      default: null,
      trim: true,
      uppercase: true,
    },
    registryId: {
      type: mongoose.Schema.Types.ObjectId,
      refPath: "registryModel",
      default: null,
    },

    registryModel: {
      type: String,
      enum: ["UniversityStudent", "Teacher"],
      default: null,
    },

    // Google OAuth fields
    googleId: { type: String, default: null },
    avatar: { type: String, default: null },
    photo: { type: String, default: null },
    // Cloudinary public_id for the current `photo`, so the old asset can be
    // deleted from Cloudinary whenever the user uploads a new one.
    photoPublicId: { type: String, default: null },
    fullName: { type: String, default: null },
    emailVerified: { type: Boolean, default: false },

    // ── Community profile fields (NEW — previously missing, which is why
    // bio/skills/displayName never actually persisted) ──────────────────
    displayName: { type: String, default: null, trim: true, maxlength: 60 },
    username: { type: String, default: null, trim: true, lowercase: true, maxlength: 40 },
    phone: { type: String, default: null, trim: true },
    department: { type: String, default: null, trim: true },
    bio: { type: String, default: "", maxlength: 280 },
    skills: { type: [String], default: [] },
    preferredLanguage: { type: String, enum: ["en", "so"], default: "en" },

    notificationPrefs: {
      groupPosts: { type: Boolean, default: true },
      commentsReplies: { type: Boolean, default: true },
      newMessages: { type: Boolean, default: true },
      meetingReminders: { type: Boolean, default: true },
      assignmentNotifications: { type: Boolean, default: true },
    },

    privacyPrefs: {
      showOnlineStatus: { type: Boolean, default: true },
      allowMessagesFrom: { type: String, enum: ["groups", "nobody"], default: "groups" },
    },

    // OTP Verification fields (never returned to client)
    verificationOTP: { type: String, default: null, select: false },
    verificationOTPExpires: { type: Date, default: null, select: false },
    passwordResetOTP: { type: String, default: null, select: false },
    passwordResetOTPExpires: { type: Date, default: null, select: false },

    // Security fields (ENTERPRISE READY)
    refreshTokens: [String],
    lastLogin: Date,
    loginAttempts: { type: Number, default: 0 },
    lockUntil: Date,
    devices: [
      {
        deviceId: String,
        userAgent: String,
        lastActive: Date,
      },
    ],

    fcmTokens: { type: [String], default: [], select: false },

    // Per-user feature locks — false disables a permission even if role allows it.
    // Keys match permission strings (e.g. "reservation.create": false).
    permissionOverrides: {
      type: Map,
      of: Boolean,
      default: {},
    },
  },
  { timestamps: true }
);

// Hash password before saving (async — no next() needed in Mongoose 8+)
userSchema.pre("save", async function () {
  if (this.isModified("password") && this.password) {
    this.password = await bcrypt.hash(this.password, 12);
  }

  if (this.isModified("status") && this.status) {
    this.accountStatus = this.status;
  }

  if (this.isModified("accountStatus") && this.accountStatus) {
    this.status = this.accountStatus;
  }
});

userSchema.index(
  { username: 1 },
  { unique: true, partialFilterExpression: { username: { $type: "string" } } }
);
userSchema.index({ role: 1, createdAt: -1 });
userSchema.index({ role: 1, accountStatus: 1 });

export default mongoose.model("User", userSchema);