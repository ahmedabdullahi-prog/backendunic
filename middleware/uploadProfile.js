// middleware/uploadProfilePhoto.js
// Handles user profile photo uploads. Stores directly to Cloudinary
// instead of the local /uploads/profiles disk folder.

import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";
import cloudinary from "../config/cloudinary.js";

const ALLOWED_MIME = ["image/jpeg", "image/jpg", "image/png", "image/webp"];

const storage = new CloudinaryStorage({
  cloudinary,
  params: (req, _file) => ({
    folder: "community/profiles",
    // req.user is set by your auth middleware (protect), so this only
    // works if uploadProfilePhoto runs AFTER protect in the route chain.
    public_id: `user_${req.user.id}_${Date.now()}`,
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
  }),
});

const fileFilter = (_req, file, cb) => {
  if (ALLOWED_MIME.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error("Only JPG, PNG, and WEBP images are allowed."), false);
  }
};

export const uploadProfilePhoto = multer({
  storage,
  fileFilter,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB
});

// NOTE: req.file.path is the Cloudinary URL to store as user.photo.
// req.file.filename is the Cloudinary public_id — store this too
// (e.g. user.photoPublicId) so the old photo can be deleted on replace.