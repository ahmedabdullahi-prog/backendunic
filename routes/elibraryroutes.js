// routes/eLibraryRoutes.js
// Mount at /api/e-library in your server.js

import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import {
  getFavorites,
  toggleFavorite,
  getRecommendations,
  getProgress,
  saveProgress,
  getBookmarks,
  addBookmark,
  removeBookmark,
  getHighlights,
  addHighlight,
  removeHighlight,
  getMyLibrary,
} from "../controller/e-librarycontroller.js";

const elibraryRoutes = express.Router();

// All e-library routes require a logged-in user
elibraryRoutes.use(protect);

// ── My library dashboard ──────────────────────────────────────────────────────
elibraryRoutes.get("/my-library", getMyLibrary);

// ── Recommendations ───────────────────────────────────────────────────────────
elibraryRoutes.get("/recommendations", getRecommendations);

// ── Favorites ─────────────────────────────────────────────────────────────────
elibraryRoutes.get("/favorites",           getFavorites);
elibraryRoutes.post("/favorites/:bookId",  toggleFavorite);

// ── Reading progress ──────────────────────────────────────────────────────────
elibraryRoutes.get("/progress/:bookId",  getProgress);
elibraryRoutes.put("/progress/:bookId",  saveProgress);

// ── Bookmarks ─────────────────────────────────────────────────────────────────
elibraryRoutes.get("/bookmarks/:bookId",         getBookmarks);
elibraryRoutes.post("/bookmarks/:bookId",        addBookmark);
elibraryRoutes.delete("/bookmarks/:bookmarkId",  removeBookmark);

// ── Highlights ────────────────────────────────────────────────────────────────
elibraryRoutes.get("/highlights/:bookId",        getHighlights);
elibraryRoutes.post("/highlights/:bookId",       addHighlight);
elibraryRoutes.delete("/highlights/:highlightId",removeHighlight);

export default elibraryRoutes;