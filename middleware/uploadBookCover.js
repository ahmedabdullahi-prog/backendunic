// UploadBooks.js — Uniso E-Library
// Multer now uses memory storage. Files are never written to local disk;
// they're held as buffers in req.files and streamed straight to Cloudinary
// (cover images as public "upload" resources, ebook PDFs as private
// "authenticated" raw resources) inside the controller.

import multer from "multer";

const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  if (file.fieldname === "coverImage") {
    if (!file.mimetype.startsWith("image/")) {
      return cb(new Error("Cover image must be an image file"), false);
    }
  }
  if (file.fieldname === "ebookFile") {
    if (file.mimetype !== "application/pdf") {
      return cb(new Error("Ebook file must be a PDF"), false);
    }
  }
  cb(null, true);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB — adjust to taste for large scanned PDFs
  },
});

export const uploadBookFiles = upload.fields([
  { name: "coverImage", maxCount: 1 },
  { name: "ebookFile", maxCount: 1 },
]);