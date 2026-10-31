/**
 * uploadRoutes.js
 * ─────────────────────────────────────────────────────────────────────────────
 * File upload routes for exams (designs, etc.)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import express from "express";
import multer from "multer";
import { uploadDesignImage } from "../controller/uploadController.js";
import { protectStudentExam } from "../middleware/StudentExamSessionMiddleware.js";

const router = express.Router();

// Configure multer for memory storage (upload_stream to Cloudinary)
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
    fileFilter: (req, file, cb) => {
        // Only allow image files
        if (file.mimetype.startsWith("image/")) {
            cb(null, true);
        } else {
            cb(new Error("Only image files are allowed"));
        }
    },
});

// POST /api/upload/design — Upload design image
router.post("/design", protectStudentExam, upload.single("image"), uploadDesignImage);

export default router;
