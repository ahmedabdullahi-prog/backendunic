// utils/cloudinaryFiles.js
// Small wrapper around Cloudinary's stream API so the controller doesn't
// need to know about upload_stream/streamifier plumbing.
//
// npm install streamifier   (if not already installed)

import streamifier from "streamifier";
import cloudinary from "../config/cloudinary.js";
/**
 * Upload a buffer (from multer memoryStorage) to Cloudinary.
 * @param {Buffer} buffer
 * @param {object} opts - passed straight through to cloudinary.uploader.upload_stream
 * @returns {Promise<object>} Cloudinary upload result (public_id, secure_url, resource_type, ...)
 */
export const uploadBufferToCloudinary = (buffer, opts = {}) =>
  new Promise((resolve, reject) => {
    const uploadOpts = {
      timestamp: Math.floor(Date.now() / 1000),
      ...opts,
    };

    const stream = cloudinary.uploader.upload_chunked_stream(uploadOpts, (err, result) => {
      if (err) {
        const message = err.message || "Cloudinary upload failed.";
        const detailedMessage = message.includes("Stale request")
          ? `${message} This usually means the server clock is out of sync or the Cloudinary credentials are invalid.`
          : message;
        return reject(new Error(detailedMessage));
      }
      resolve(result);
    });
    streamifier.createReadStream(buffer).pipe(stream);
  });

/**
 * Upload a book cover image — public, so it can be shown directly in <img src>.
 */
export const uploadCoverImage = (buffer) =>
  uploadBufferToCloudinary(buffer, {
    folder: "uniso/covers",
    resource_type: "image",
    type: "upload", // public
    overwrite: false,
  });

/**
 * Upload a book PDF — PRIVATE. type: "authenticated" means Cloudinary will
 * refuse to serve this resource at all unless the request carries a valid
 * signature, so the raw secure_url returned here is not, by itself, usable
 * by a client to fetch the file.
 */
export const uploadEbookFile = (buffer) =>
  uploadBufferToCloudinary(buffer, {
    folder: "uniso/ebooks",
    resource_type: "raw",
    type: "authenticated", // private
    overwrite: false,
  });

/**
 * Delete a Cloudinary resource by publicId. Never throws — deletion
 * failures shouldn't block the surrounding DB operation, just log them.
 */
export const deleteCloudinaryResource = async (publicId, resourceType = "raw", type = "authenticated") => {
  if (!publicId) return;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type });
  } catch (err) {
    console.error(`Failed to delete Cloudinary resource ${publicId}:`, err.message);
  }
};

/**
 * Build a short-lived signed URL for a private ebook resource.
 * This should NEVER be sent to the client directly — only fetched
 * server-side and streamed/piped to the response (see readEbook controller).
 */
export const getSignedEbookUrl = (
  publicId,
  { format = "pdf", resourceType = "raw", expiresInSeconds = 60 } = {}
) =>
  cloudinary.utils.private_download_url(publicId, format, {
    resource_type: resourceType,
    type: "authenticated",
    expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
  });