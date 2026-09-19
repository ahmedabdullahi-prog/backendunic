import express from "express";
import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";

import cloudinary from "../config/cloudinary.js";
import { protect } from "../middleware/AuthMiddleware.js";
import {
  getSettings,
  updateProfileSettings,
  updateNotificationSettings,
  updatePrivacySettings,
} from "../controller/communcitysettingcontroler.js";

// Was: multer({ dest: "uploads/" }) — plain local disk storage. That's why
// the photo disappeared on refresh/restart: it saved to a local folder with
// no extension and (most likely) no static route serving it, and on hosts
// with an ephemeral filesystem the folder is wiped on every redeploy.
// Now uses the same Cloudinary storage as your other profile-photo uploads.
const storage = new CloudinaryStorage({
  cloudinary,
  params: (req, _file) => ({
    folder: "community/profiles",
    public_id: `user_${req.user.id}_${Date.now()}`,
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
  }),
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    cb(null, allowed.includes(file.mimetype));
  },
});

const communcitysettingroutes = express.Router();
communcitysettingroutes.use(protect);

communcitysettingroutes.get("/", getSettings);
communcitysettingroutes.put("/profile", upload.single("photo"), updateProfileSettings);
communcitysettingroutes.put("/notifications", updateNotificationSettings);
communcitysettingroutes.put("/privacy", updatePrivacySettings);

export default communcitysettingroutes;