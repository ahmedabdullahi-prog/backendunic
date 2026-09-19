/**
 * uploadController.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Handles file uploads to Cloudinary
 * ─────────────────────────────────────────────────────────────────────────────
 */

import cloudinary from "../config/cloudinary.js";
import { catchAsync } from "../utils/catchAsync.js";
import AppError from "../utils/AppError.js";

/**
 * Upload design image to Cloudinary
 * Expects req.file from multer middleware
 */
export const uploadDesignImage = catchAsync(async (req, res) => {
    if (!req.file) {
        throw new AppError("No file provided", 400);
    }

    // Upload buffer to Cloudinary using upload_stream
    const uploadStream = cloudinary.uploader.upload_stream(
        {
            folder: "exams/designs",
            resource_type: "auto",
            public_id: `design-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        },
        (error, result) => {
            if (error) {
                throw new AppError(`Upload failed: ${error.message}`, 500);
            }

            res.status(200).json({
                status: "success",
                url: result.secure_url,
                public_id: result.public_id,
            });
        }
    );

    uploadStream.end(req.file.buffer);
});
