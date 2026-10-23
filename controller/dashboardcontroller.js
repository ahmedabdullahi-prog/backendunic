import mongoose from "mongoose";
import Borrow from "../model/Borrow.js";
import Book from "../model/Book.js";
import BookView from "../model/BookView.js";
import Reservation from "../model/Reservation.js";
import ActivityLog from "../model/ActivityLog.js";
import ReadingProgress from "../model/ReadingProgress.js";
import { DateTime } from "luxon";
import { countForUser } from "../services/notificationService.js";
import { getUserStreakAndGoal, logActivity, OFFICIAL_TZ } from "../services/activityLogService.js";

const DUE_SOON_DAYS = 3;

// ── GET /api/dashboard/stats ────────────────────────────────────────────────
export const getDashboardStats = async (req, res) => {
  try {
    const userId = req.user._id;
    const now = DateTime.now().setZone(OFFICIAL_TZ);
    const dueSoonCutoff = now.plus({ days: DUE_SOON_DAYS }).toJSDate();
    const nowDate = now.toJSDate();

    const [borrowedCount, dueSoonCount, unreadCount, reservationsCount, streakData] = await Promise.all([
      Borrow.countDocuments({ borrower: userId, status: { $in: ["active", "overdue"] } }),
      Borrow.countDocuments({
        borrower: userId,
        status: "active",
        dueDate: { $gte: nowDate, $lte: dueSoonCutoff },
      }),
      countForUser(userId),
      Reservation.countDocuments({
        user: userId,
        status: { $in: ["pending", "active"] },
        endTime: { $gte: nowDate },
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
      format: { $in: ["ebook", "both"] },
      "ebookFile.publicId": { $exists: true, $ne: "" },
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

    const events = await ActivityLog.find({ user: userId })
      .sort({ createdAt: -1 })
      .limit(20)
      .select("type refId createdAt")
      .lean();

    const bookViewIds = events.filter((event) => event.type === "book_view").map((event) => event.refId);
    const borrowIds = events.filter((event) => ["borrow", "return"].includes(event.type)).map((event) => event.refId);
    const [books, borrows] = await Promise.all([
      Book.find({ _id: { $in: bookViewIds }, status: "active" }).select("_id title").lean(),
      Borrow.find({ _id: { $in: borrowIds }, borrower: userId })
        .populate("book", "title")
        .select("_id book")
        .lean(),
    ]);
    const bookById = new Map(books.map((book) => [String(book._id), book]));
    const borrowById = new Map(borrows.map((borrow) => [String(borrow._id), borrow]));

    const activity = events.flatMap((event) => {
      const timestamp = event.createdAt;
      if (event.type === "book_view") {
        const book = bookById.get(String(event.refId));
        return [{
          type: event.type,
          title: book?.title,
          label: book ? `Opened "${book.title}"` : "Opened a book",
          time: formatRelativeTime(timestamp),
          ...(book ? { href: `/e-library/reader/${book._id}` } : {}),
          occurredAt: timestamp,
        }];
      }
      if (event.type === "borrow" || event.type === "return") {
        const borrow = borrowById.get(String(event.refId));
        const verb = event.type === "return" ? "Returned" : "Borrowed";
        return [{
          type: event.type,
          title: borrow?.book?.title,
          label: borrow?.book ? `${verb} "${borrow.book.title}"` : `${verb} a book`,
          time: formatRelativeTime(timestamp),
          href: "/e-library/my-borrows",
          occurredAt: timestamp,
        }];
      }
      if (event.type === "reservation_checkin") {
        return [{
          type: event.type,
          label: "Checked in to a library reservation",
          time: formatRelativeTime(timestamp),
          href: "/my-reservations",
          occurredAt: timestamp,
        }];
      }
      return [];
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
      .limit(25)
      .populate("book", "title author coverImage status")
      .lean();

    const visibleViews = views.filter((v) => v.book && v.book.status === "active");
    const progress = await ReadingProgress.find({
      userId,
      bookId: { $in: visibleViews.map((view) => view.book._id) },
    }).select("bookId percent").lean();
    const progressByBook = new Map(progress.map((item) => [String(item.bookId), item.percent]));

    const books = visibleViews.map((v) => ({
        _id: v.book._id,
        title: v.book.title,
        author: v.book.author,
        cover: v.book.coverImage?.url || null,
        progress: progressByBook.get(String(v.book._id)) ?? 0,
        viewedAt: v.viewedAt,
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

    const book = await Book.findOne({ _id: bookId, status: "active" }).select("_id").lean();
    if (!book) return res.status(404).json({ message: "Book not found" });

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
export function formatRelativeTime(date) {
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