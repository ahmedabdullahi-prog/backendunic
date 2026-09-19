// backend/middleware/upload.js
// Handles image uploads for exam questions (Coding Lab, Design Lab, Terminal Lab).
// Now stores directly to Cloudinary instead of the local disk.

import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";
import cloudinary from "../config/cloudinary.js";

const ALLOWED_MIME = /^image\/(jpeg|png|webp|gif)$/i;

const storage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder: "exam-images",
    allowed_formats: ["jpg", "jpeg", "png", "webp", "gif"],
    // resource_type defaults to "image", which is correct here.
  },
});

const fileFilter = (req, file, cb) => {
  const mimeOk = ALLOWED_MIME.test(file.mimetype);
  if (mimeOk) return cb(null, true);
  cb(new Error("Only image files (jpg, png, webp, gif) are allowed"));
};

export const uploadImage = multer({
  storage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB per image
});

// NOTE: req.file.path is now the full Cloudinary URL (https://res.cloudinary.com/...).
// req.file.filename is the Cloudinary public_id — save this if you ever need
// to delete the image later via cloudinary.uploader.destroy(publicId).