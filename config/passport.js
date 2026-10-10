import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { googleClientID, googleClientSecret } from "./config.js";
import AuditLog from "../model/AuditLog.js";
import { resolveGoogleCallbackUrl } from "../utils/googleAuthConfig.js";
import { authService } from "../services/auth.service.js";

const callbackURL = resolveGoogleCallbackUrl(process.env);

if (!googleClientID || !googleClientSecret) {
  console.warn(
    "Google OAuth not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable social login."
  );
} else {
  console.log("[Google OAuth] Callback URL:", callbackURL);

  passport.use(
    new GoogleStrategy(
      {
        clientID: googleClientID,
        clientSecret: googleClientSecret,
        callbackURL,
        userProfileURL: "https://www.googleapis.com/oauth2/v3/userinfo",
      },
      async (_accessToken, _refreshToken, profile, done) => {
        try {
          const emailEntry = profile.emails?.[0];
          const email = emailEntry?.value?.toLowerCase();
          const emailVerified = emailEntry?.verified ?? profile._json?.email_verified;
          const photo = profile.photos?.[0]?.value;

          const user = await authService.findOrCreateGoogleUser({
            googleId: profile.id,
            email,
            name: profile.displayName || email?.split("@")[0] || "Google User",
            photo,
            emailVerified,
          });

          await AuditLog.create({
            userId: user._id,
            action: user.createdAt && Date.now() - new Date(user.createdAt).getTime() < 5000
              ? "user_registered"
              : "user_logged_in",
            details: { provider: "google", lastLogin: user.lastLogin },
            performedBy: null,
          });

          return done(null, user);
        } catch (err) {
          return done(err, null);
        }
      }
    )
  );
}
