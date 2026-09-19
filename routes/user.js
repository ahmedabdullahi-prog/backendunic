// import passport from "passport";
// import {
//   generateToken,
//   getCurrentUser,
//   loginUser,
//   logoutUser,
//   registerUser,
//   verifyEmailCode,
//   resendVerificationCode,
//   updatePassword,
//   updateProfile,
//   upload,
//   forgotPassword,
//   resetPassword,
//   confirmUniversityId,
//   checkUniversityId,
//   saveFcmToken,
//   getFirebaseConfig,

// } from "../controller/UserController.js";
// import express from 'express'
// import { protect } from "../middleware/AuthMiddleware.js";
// import { loginRules, registerRules } from "../middleware/validate.js";


// const userRoutes = express.Router();

// userRoutes.post('/register', registerRules, registerUser)
// userRoutes.post('/login', loginUser)
// userRoutes.post('/verify-code', verifyEmailCode)
// userRoutes.post('/resend-code', resendVerificationCode)
// userRoutes.post('/logout', logoutUser)
// userRoutes.get('/me', protect, getCurrentUser)
// // FCM (web push) helpers
// userRoutes.get("/firebase-config", getFirebaseConfig);
// userRoutes.post("/fcm-token", protect, saveFcmToken);
// // Step 1: Check if University ID exists and is available
// // POST /api/user/verify-university-id/check
// // Body: { universityId: "SOM-2024-001" }
// userRoutes.post("/verify-university-id/check", protect, checkUniversityId);
// userRoutes.post("/verify-university-id/confirm", protect, confirmUniversityId);
 
// // Google OAuth routes
// userRoutes.get(
//   "/auth/google",
//   passport.authenticate("google", {
//     scope: ["profile", "email"],
//   })
// );

// // Google OAuth callback route
// userRoutes.get("/auth/google/callback", (req, res, next) => {
//   passport.authenticate("google", { session: false }, (err, user, info) => {
//     if (err) {
//       const msg = encodeURIComponent(err.message || "OAuth error");
//       return res.redirect(`http://127.0.0.1:5173/oauth-callback?error=${msg}`);
//     }

//     if (!user) {
//       const msg = encodeURIComponent(info?.message || "Authentication failed");
//       return res.redirect(`http://127.0.0.1:5173/oauth-callback?error=${msg}`);
//     }

//     const token = generateToken(user._id);
//     res.cookie("token", token, {
//       httpOnly: true,
//       secure: false,
//       sameSite: "lax",
//       maxAge: 30 * 24 * 60 * 60 * 1000,
//       path: "/",
//     });

//     // Success: redirect to frontend oauth callback without error
//     return res.redirect("http://127.0.0.1:5173/oauth-callback");
//   })(req, res, next);
// });
// // Profile update — multipart/form-data because it carries a file
// // upload.single("photo") must come BEFORE your controller so req.file is populated
// userRoutes.put("/profile", protect, upload.single("photo"), updateProfile);

// // Password change — plain JSON, no file
// userRoutes.put("/password", protect, updatePassword)
// userRoutes.post("/forgot-password", forgotPassword);
// userRoutes.post("/reset-password", resetPassword);

// export default userRoutes;
