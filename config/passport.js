import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { googleClientID, googleClientSecret } from "./config.js";
import User from "../model/User.js";
import AuditLog from "../model/AuditLog.js";

// Skip registration if credentials are not configured
if (!googleClientID || !googleClientSecret) {
  console.warn(
    "Google OAuth not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable social login."
  );
} else {
  passport.use(
    new GoogleStrategy(
      {
        clientID: googleClientID,
        clientSecret: googleClientSecret,
        callbackURL: process.env.GOOGLE_CALLBACK_URL || `${(process.env.SERVER_URL || "").replace(/\/+$/, "")}/api/v1/auth/google/callback`,
        userProfileURL: "https://www.googleapis.com/oauth2/v3/userinfo", // force current endpoint
      },
      async (_accessToken, _refreshToken, profile, done) => {
        try {
          const email = profile.emails?.[0]?.value?.toLowerCase();
          if (!email) return done(new Error("No email returned from Google"), null);

          const photo = profile.photos?.[0]?.value;

          // ── 1. Returning user (matched by Google ID) ──────────────────────
          let user = await User.findOne({ googleId: profile.id });

          if (!user) {
            // ── 2. Email-only match (user registered locally, now using Google)
            user = await User.findOne({ email });
          }

          if (user) {
            // Patch missing Google fields without overwriting existing data
            user.googleId = user.googleId || profile.id;
            user.provider = "google";
            user.emailVerified = true;
            user.isVerified = true;
            user.avatar = user.avatar || photo;
            user.photo = user.photo || photo;
            user.lastLogin = new Date();
            await user.save();

            await AuditLog.create({
              userId: user._id,
              action: "user_logged_in",
              details: { provider: "google", lastLogin: user.lastLogin },
              performedBy: null,
            });

            return done(null, user);
          }

          // ── 3. Brand-new user ─────────────────────────────────────────────
          const newUser = await User.create({
            email,
            name: profile.displayName,
            fullName: profile.displayName,
            avatar: photo,
            photo,
            googleId: profile.id,
            role: "student",
            provider: "google",
            emailVerified: true,
            isVerified: true,
            status: "active",
            lastLogin: new Date(),
          });

          await AuditLog.create({
            userId: newUser._id,
            action: "user_registered",
            details: { provider: "google", lastLogin: newUser.lastLogin },
            performedBy: null,
          });

          return done(null, newUser);
        } catch (err) {
          return done(err, null);
        }
      }
    )
  );
}