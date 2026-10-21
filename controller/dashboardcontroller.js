import mongoose from "mongoose";
import Borrow from "../model/Borrow.js";
import Book from "../model/Book.js";
import BookView from "../model/BookView.js";
import Reservation from "../model/Reservation.js";
import { countForUser } from "../services/notificationService.js";
import { getUserStreakAndGoal, logActivity } from "../services/activityLogService.js";

const DUE_SOON_DAYS = 3;

// ── GET /api/dashboard/stats ────────────────────────────────────────────────
export const getDashboardStats = async (req, res) => {
  try {
    const userId = req.user._id;
    const now = new Date();
    const dueSoonCutoff = new Date(now.getTime() + DUE_SOON_DAYS * 24 * 60 * 60 * 1000);

    const [borrowedCount, dueSoonCount, unreadCount, reservationsCount, streakData] = await Promise.all([
      Borrow.countDocuments({ borrower: userId, status: "active", dueDate: { $gte: now } }),
      Borrow.countDocuments({
        borrower: userId,
        status: "active",
        dueDate: { $gte: now, $lte: dueSoonCutoff },
      }),
      countForUser(userId),
      Reservation.countDocuments({
        user: userId,
        status: { $in: ["pending", "active"] },
        endTime: { $gte: now },
      }),
      getUserStreakAndGoal(userId),
    ]);

    res.json({
      borrowed: borrowedCount,
      reservations: reservationsCount,
      dueSoon: dueSoonCount,
      unread: unreadCount,
      streak: streakData.streak,
      completedToday: streakData.completedToday,
      dailyGoal: streakData.dailyGoal,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load dashboard stats", error: err.message });
  }
};

// ── GET /api/dashboard/recommended-books ────────────────────────────────────
export const getRecommendedBooks = async (req, res) => {
  try {
    const userId = req.user._id;

    const activeBorrows = await Borrow.find({ borrower: userId, status: "active" })
      .select("book")
      .lean();
    const excludeIds = activeBorrows.map((b) => b.book);

    const books = await Book.find({
      status: "active",
      _id: { $nin: excludeIds },
    })
      .sort({ borrowCount: -1, createdAt: -1 })
      .limit(10)
      .select("title author coverImage")
      .lean();

    res.json(
      books.map((b) => ({
        _id: b._id,
        title: b.title,
        author: b.author,
        cover: b.coverImage?.url || null,
      }))
    );
  } catch (err) {
    res.status(500).json({ message: "Failed to load recommended books", error: err.message });
  }
};

// ── GET /api/dashboard/recent-activity ──────────────────────────────────────
export const getRecentActivity = async (req, res) => {
  try {
    const userId = req.user._id;

    const recentBorrows = await Borrow.find({ borrower: userId })
      .sort({ updatedAt: -1 })
      .limit(10)
      .populate("book", "title")
      .lean();

    const activity = recentBorrows.map((b) => {
      const bookTitle = b.book?.title || "a book";
      if (b.status === "returned" && b.returnedAt) {
        return { label: `Returned "${bookTitle}"`, time: formatRelativeTime(b.returnedAt) };
      }
      if (b.status === "overdue") {
        return { label: `"${bookTitle}" is overdue`, time: formatRelativeTime(b.dueDate) };
      }
      return { label: `Borrowed "${bookTitle}"`, time: formatRelativeTime(b.borrowedAt) };
    });

    res.json(activity);
  } catch (err) {
    res.status(500).json({ message: "Failed to load recent activity", error: err.message });
  }
};

// ── GET /api/dashboard/recently-viewed ──────────────────────────────────────
export const getRecentlyViewedBooks = async (req, res) => {
  try {
    const userId = req.user._id;

    const views = await BookView.find({ user: userId })
      .sort({ viewedAt: -1 })
      .limit(10)
      .populate("book", "title author coverImage status")
      .lean();

    const books = views
      .filter((v) => v.book && v.book.status === "active")
      .map((v) => ({
        _id: v.book._id,
        title: v.book.title,
        author: v.book.author,
        cover: v.book.coverImage?.url || null,
      }));

    res.json(books);
  } catch (err) {
    res.status(500).json({ message: "Failed to load recently viewed books", error: err.message });
  }
};

// ── POST /api/dashboard/log-view ────────────────────────────────────────────
export const logBookView = async (req, res) => {
  try {
    const userId = req.user._id;
    const { bookId } = req.body;

    if (!bookId || !mongoose.Types.ObjectId.isValid(bookId)) {
      return res.status(400).json({ message: "Valid bookId is required" });
    }

    await BookView.findOneAndUpdate(
      { user: userId, book: bookId },
      { $set: { viewedAt: new Date() } },
      { upsert: true }
    );

    await logActivity(userId, 'book_view', new mongoose.Types.ObjectId(bookId));

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: "Failed to log book view", error: err.message });
  }
};

// ── Helper ───────────────────────────────────────────────────────────────────
function formatRelativeTime(date) {
  const diffMs = Date.now() - new Date(date).getTime();
  const diffMins = Math.round(diffMs / 60000);

  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;

  const diffHours = Math.round(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.round(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  return new Date(date).toLocaleDateString();
}