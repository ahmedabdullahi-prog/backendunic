// routes/books.js  — Uniso E-Library Backend (Advanced Pro Version)
// Public and admin book routes.

import express from "express";
import Book from "../model/Book.js";
import Favorite from "../model/Favorite.js";
import ReadingProgress from "../model/ReadingProgress.js";
import Bookmark from "../model/Bookmark.js";
import Note from "../model/Note.js";
import { protect } from "../middleware/AuthMiddleware.js";
import { authorize } from "../middleware/authorize.js";
import { requirePermission } from "../middleware/Rbac.js";
import { uploadBookFiles } from "../UploadBooks.js";
import { requireUniversityVerification } from "../middleware/requireUniversityVerification.js";
import {
    listBooks,
    getBook,
    createBook,
    updateBook,
    deleteBook,
    listPublicBooks,
    getPublicBook,
    readEbook,
    getLatestBooks,
} from "../controller/BookController.js";

// PUBLIC ROUTER (mounted at /api/books)
export const publicBookRouter = express.Router();

// Latest books
publicBookRouter.get("/latest", getLatestBooks);

// Personalized recommendations handler
const getPersonalizedRecommendations = async (req, res) => {
    try {
        const userId = req.user._id;
        const limit = parseInt(req.query.limit) || 6;

        // Gather favorites + recent reading progress
        const [favorites, progressRecords] = await Promise.all([
            Favorite.find({ userId }).populate("bookId", "category author tags _id"),
            ReadingProgress.find({ userId }).populate("bookId", "category author tags _id").sort({ updatedAt: -1 }).limit(20),
        ]);

        const interactedBookIds = new Set();
        const categoryScores = {};
        const authorScores = {};

        const bumpScore = (map, key, weight) => {
            if (!key) return;
            map[key] = (map[key] || 0) + weight;
        };

        favorites.forEach((f) => {
            if (!f.bookId) return;
            interactedBookIds.add(String(f.bookId._id));
            bumpScore(categoryScores, f.bookId.category, 3);
            bumpScore(authorScores, f.bookId.author, 2);
        });

        progressRecords.forEach((p, idx) => {
            if (!p.bookId) return;
            interactedBookIds.add(String(p.bookId._id));
            const recencyWeight = Math.max(1, 5 - idx * 0.2);
            bumpScore(categoryScores, p.bookId.category, recencyWeight);
            bumpScore(authorScores, p.bookId.author, recencyWeight * 0.5);
        });

        // Fallback: popular books if we have no signals
        if (Object.keys(categoryScores).length === 0) {
            const popular = await Book.find({})
                .sort({ borrowCount: -1, createdAt: -1 })
                .limit(limit)
                .select("-content");
            return res.json({ data: popular, basis: "popular" });
        }

        const topCategories = Object.entries(categoryScores)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([cat]) => cat);

        const topAuthors = Object.entries(authorScores)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([a]) => a);

        let candidates = await Book.find({
            _id: { $nin: Array.from(interactedBookIds) },
            $or: [
                { category: { $in: topCategories } },
                { author: { $in: topAuthors } },
            ],
        })
            .sort({ borrowCount: -1, createdAt: -1 })
            .limit(limit * 2)
            .select("-content");

        if (candidates.length < limit) {
            const fillerIds = [...interactedBookIds, ...candidates.map((c) => String(c._id))];
            const filler = await Book.find({ _id: { $nin: fillerIds } })
                .sort({ borrowCount: -1 })
                .limit(limit - candidates.length)
                .select("-content");
            candidates = [...candidates, ...filler];
        }

        const scored = candidates.map((book) => {
            let score = 0;
            if (topCategories.includes(book.category)) score += categoryScores[book.category] || 0;
            if (topAuthors.includes(book.author)) score += authorScores[book.author] || 0;
            return { book, score };
        });

        scored.sort((a, b) => b.score - a.score);
        const result = scored.slice(0, limit).map((s) => s.book);

        res.json({ data: result, basis: "personalized" });
    } catch (err) {
        console.error("Recommendation error:", err);
        res.status(500).json({ message: "Failed to load recommendations" });
    }
};

// Expose recommendation endpoints (two paths supported)
publicBookRouter.get("/recommended", protect, getPersonalizedRecommendations);
publicBookRouter.get("/recommendations/personalized", protect, getPersonalizedRecommendations);

// Public book listing and details
publicBookRouter.get("/", listPublicBooks);
publicBookRouter.get("/:id", getPublicBook);
publicBookRouter.get(
    "/:id/read",
    protect,
    requirePermission("book.view"),
    requireUniversityVerification,
    readEbook
);

// User-specific endpoints
publicBookRouter.get("/favorites/mine", protect, async (req, res) => {
    try {
        const favs = await Favorite.find({ userId: req.user._id }).populate("bookId").sort({ createdAt: -1 }).lean();
        res.json({ data: favs.map((f) => f.bookId).filter(Boolean) });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.post("/:id/favorite", protect, async (req, res) => {
    try {
        const userId = req.user._id;
        const bookId = req.params.id;
        const exists = await Favorite.findOne({ userId, bookId });
        if (exists) {
            await Favorite.deleteOne({ _id: exists._id });
            return res.json({ data: { favorited: false } });
        }
        await Favorite.create({ userId, bookId });
        res.json({ data: { favorited: true } });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.get("/:id/progress", protect, async (req, res) => {
    try {
        const progress = await ReadingProgress.findOne({ userId: req.user._id, bookId: req.params.id }).lean();
        res.json({ data: progress ?? null });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.put("/:id/progress", protect, async (req, res) => {
    try {
        const { lastPage, percent, timeSpent } = req.body;
        const progress = await ReadingProgress.findOneAndUpdate(
            { userId: req.user._id, bookId: req.params.id },
            {
                $set: { lastPage, percent, lastReadAt: new Date() },
                $inc: { timeSpent: timeSpent ?? 0 },
                $setOnInsert: { userId: req.user._id, bookId: req.params.id },
            },
            { upsert: true, returnDocument: "after" }
        );
        res.json({ data: progress });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.get("/progress/all", protect, async (req, res) => {
    try {
        const all = await ReadingProgress.find({ userId: req.user._id }).populate({ path: "bookId", select: "-content" }).sort({ lastReadAt: -1 }).lean();
        res.json({ data: all });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.get("/bookmarks/all", protect, async (req, res) => {
    try {
        const bms = await Bookmark.find({ userId: req.user._id }).populate({ path: "bookId", select: "title author coverImage category format" }).sort({ createdAt: -1 }).lean();
        res.json({ data: bms });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.get("/:id/bookmarks", protect, async (req, res) => {
    try {
        const bms = await Bookmark.find({ userId: req.user._id, bookId: req.params.id }).sort({ page: 1 }).lean();
        res.json({ data: bms });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.post("/:id/bookmarks", protect, async (req, res) => {
    try {
        const { page, note = "" } = req.body;
        const bm = await Bookmark.findOneAndUpdate(
            { userId: req.user._id, bookId: req.params.id, page },
            { $set: { note } },
            { upsert: true, returnDocument: "after" }
        );
        res.status(201).json({ data: bm });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.delete("/:id/bookmarks/:bookmarkId", protect, async (req, res) => {
    try {
        const deleted = await Bookmark.deleteOne({
            _id: req.params.bookmarkId,
            userId: req.user._id,
            bookId: req.params.id,
        });

        if (deleted.deletedCount === 0) {
            return res.status(404).json({ message: "Bookmark not found" });
        }

        res.json({ data: { deleted: true } });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.get("/:id/notes", protect, async (req, res) => {
    try {
        const notes = await Note.find({ userId: req.user._id, bookId: req.params.id }).sort({ page: 1 }).lean();
        const map = {};
        notes.forEach((n) => { map[n.page] = n.text; });
        res.json({ data: map, notes });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

publicBookRouter.put("/:id/notes/:page", protect, async (req, res) => {
    try {
        const { text } = req.body;
        if (!text?.trim()) {
            await Note.deleteOne({ userId: req.user._id, bookId: req.params.id, page: Number(req.params.page) });
            return res.json({ data: { deleted: true } });
        }
        const note = await Note.findOneAndUpdate(
            { userId: req.user._id, bookId: req.params.id, page: Number(req.params.page) },
            { $set: { text: text.trim() } },
            { upsert: true, returnDocument: "after" }
        );
        res.json({ data: note });
    } catch (err) { res.status(500).json({ message: err.message }); }
});

// ADMIN ROUTES
export const adminBookRouter = express.Router();

adminBookRouter.use(protect);
adminBookRouter.use(authorize("admin"));

adminBookRouter
    .route("/")
    .get(listBooks)
    .post(uploadBookFiles, createBook);

adminBookRouter
    .route("/:id")
    .get(getBook)
    .put(uploadBookFiles, updateBook)
    .delete(deleteBook);

export default publicBookRouter;
