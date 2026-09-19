// routes/PostRoutes.js
// All community post routes.
//
// Order matters: static paths (/trending, /search) MUST come before /:id so
// Express does not interpret "trending" or "search" as a Mongo ObjectId.
//
// CHANGES:
//   - File uploads (images/videos/pdfs) now go straight to Cloudinary
//     instead of local disk via multer-storage-cloudinary.
//   - Added GET /user/:id/stats → post/like/comment counts for the new
//     UserDetailsPage.

import express from "express";
import multer  from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";

import cloudinary   from "../config/cloudinary.js";
import { protect }  from "../middleware/AuthMiddleware.js";
import {
  getFeed,
  searchPosts,
  getTrending,
  getTrendingPosts,
  getPost,
  createPost,
  updatePost,
  deletePost,
  toggleLike,
  addComment,
  deleteComment,
  replyToComment,
  updateComment,
  reportPost,
  toggleBookmark,
  getCommunityUser,
  translatePost,
  getUserPostsByUser,
  getUserProfileStats,
} from "../controller/PostController.js";

// ── Cloudinary upload setup ──────────────────────────────────────────────────
// Images, videos, and PDFs all go to the "community/posts" Cloudinary folder.
// No more local uploads/community directory or express.static needed for these.
const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "application/pdf",
];

const storage = new CloudinaryStorage({
  cloudinary,
  params: async (_req, file) => ({
    folder: "community/posts",
    // "raw" is required for PDFs; "auto" lets Cloudinary pick image vs video.
    resource_type: file.mimetype === "application/pdf" ? "raw" : "auto",
    public_id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  }),
});

const upload = multer({
  storage,
  // 50MB ceiling — videos need far more than the old 5MB image-only limit.
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    cb(null, ALLOWED_MIME_TYPES.includes(file.mimetype));
  },
});

// ── Router ────────────────────────────────────────────────────────────────────
const PostRoutes = express.Router();

// All routes require authentication
PostRoutes.use(protect);

// Static routes — MUST come before /:id
PostRoutes.get("/trending/tags", getTrending);
PostRoutes.get("/trending",      getTrendingPosts);
PostRoutes.get("/search",        searchPosts);

// Feed + CRUD
PostRoutes.get("/",  getFeed);
// IMPORTANT: field name is "files" (plural), matches upload.array below.
// Accepts up to 10 files per post, any mix of image/video/pdf.
PostRoutes.post("/", upload.array("files", 10), createPost);

// Like / bookmark — before /:id would conflict; use explicit subpaths on :id
PostRoutes.put("/:id/like",     toggleLike);
PostRoutes.put("/:id/bookmark", toggleBookmark);

// Translate — Feature 3
PostRoutes.post("/:id/translate", translatePost);

// Comments
PostRoutes.post("/:id/comments",                  addComment);
PostRoutes.post("/:id/comments/:commentId/reply", replyToComment);
PostRoutes.patch("/:id/comments/:commentId",      updateComment);
PostRoutes.delete("/:id/comments/:commentId",     deleteComment);

// Report
PostRoutes.post("/:id/report", reportPost);

// Community user profile
PostRoutes.get("/user/:id",       getCommunityUser);
PostRoutes.get("/user/:id/posts", getUserPostsByUser);   // "Posts" tab
PostRoutes.get("/user/:id/stats", getUserProfileStats);  // NEW — UserDetailsPage stats

// Single post (after static routes)
PostRoutes.get("/:id",    getPost);
PostRoutes.patch("/:id",  updatePost);
PostRoutes.delete("/:id", deletePost);

PostRoutes.get("/:id/posts", getUserPostsByUser);   // ADD THIS
PostRoutes.get("/:id/stats", getUserProfileStats);  // ADD THIS


export default PostRoutes;