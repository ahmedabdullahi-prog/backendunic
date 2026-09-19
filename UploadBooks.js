import multer from "multer";
import path from "path";
import fs from "fs";
import { AppError } from "./utils/AppError.js";

// ─── Ensure upload dirs exist ─────────────────────────────────────────────────
const ensureDir = (dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
};

ensureDir("uploads/covers");
ensureDir("uploads/ebooks");

// ─── Storage engines ──────────────────────────────────────────────────────────
const coverStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, "uploads/covers"),
  filename:    (_req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    const name = `cover-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    cb(null, name);
  },
});

const ebookStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, "uploads/ebooks"),
  filename:    (_req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    const name = `ebook-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    cb(null, name);
  },
});

// ─── File filters ─────────────────────────────────────────────────────────────
const imageFilter = (_req, file, cb) => {
  const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  if (allowed.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new AppError("Only JPG, PNG, WebP, or GIF images are allowed", 400), false);
  }
};

const pdfFilter = (_req, file, cb) => {
  if (file.mimetype === "application/pdf") {
    cb(null, true);
  } else {
    cb(new AppError("Only PDF files are allowed", 400), false);
  }
};

// ─── Combined upload (cover + ebook in one request) ───────────────────────────
// multer doesn't natively support two storages in one instance,
// so we use memoryStorage as a router and re-save, OR we use fields()
// with separate diskStorage per fieldname via a custom approach.
// Simplest production pattern: two separate multer instances called in sequence.

export const uploadCover = multer({
  storage:  coverStorage,
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024 },   // 5 MB
}).single("coverImage");

export const uploadEbook = multer({
  storage:  ebookStorage,
  fileFilter: pdfFilter,
  limits: { fileSize: 50 * 1024 * 1024 },  // 50 MB
}).single("ebookFile");

// ─── Combined middleware: handle both fields in one multipart request ──────────
// Usage: router.post("/", uploadBookFiles, createBook)
export const uploadBookFiles = (req, res, next) => {
  const upload = multer({
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter(req, file, cb) {
      if (file.fieldname === "coverImage") return imageFilter(req, file, cb);
      if (file.fieldname === "ebookFile")  return pdfFilter(req, file, cb);
      cb(new AppError(`Unexpected field: ${file.fieldname}`, 400), false);
    },
    storage: multer.diskStorage({
      destination(_req, file, cb) {
        if (file.fieldname === "coverImage") cb(null, "uploads/covers");
        else                                 cb(null, "uploads/ebooks");
      },
      filename(_req, file, cb) {
        const prefix = file.fieldname === "coverImage" ? "cover" : "ebook";
        const ext    = path.extname(file.originalname).toLowerCase();
        cb(null, `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
      },
    }),
  }).fields([
    { name: "coverImage", maxCount: 1 },
    { name: "ebookFile",  maxCount: 1 },
  ]);

  upload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      return next(new AppError(`Upload error: ${err.message}`, 400));
    }
    next(err);
  });
};
