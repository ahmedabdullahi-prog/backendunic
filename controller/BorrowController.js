import Borrow from "../model/Borrow.js";
import Book from "../model/Book.js";
import User from "../model/User.js";
import { AppError } from "../utils/AppError.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { notifyBookReturned, notifyBookBorrowed, notifyBookExtended, notifyBookLost } from "../services/notificationService.js";
import { sendBookBorrowedEmail } from "../services/emailService.js";
import { logActivity } from "../services/activityLogService.js";

const broadcastToUser = () => { };
const broadcastToAdmins = () => { };
const SOCKET_EVENTS = { NOTIFICATION: "notification:new" };

// ─────────────────────────────────────────────────────────────────────────────
// Helper — auto-mark overdue borrows
// ─────────────────────────────────────────────────────────────────────────────
const syncOverdueStatus = async () => {
  await Borrow.updateMany(
    { status: "active", dueDate: { $lt: new Date() } },
    { status: "overdue" }
  );
};


const fmtDate = (d) =>
  new Date(d).toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric",
  });

// ─────────────────────────────────────────────────────────────────────────────
// ISSUE BOOK
// POST /api/admin/borrows
// Body: { bookId, borrowerId, dueDate, notes? }
// ─────────────────────────────────────────────────────────────────────────────
export const issueBook = async (req, res, next) => {
  try {
    const { bookId, borrowerId, dueDate, notes } = req.body;

    // Validate book
    const book = await Book.findById(bookId);
    if (!book) return next(new AppError("Book not found", 404));
    if (book.format === "ebook")
      return next(new AppError("E-books cannot be borrowed physically", 400));
    if (book.availableCopies <= 0)
      return next(new AppError("No copies available", 400));

    // Validate borrower
    const borrower = await User.findById(borrowerId).select("_id fullName name email role");
    if (!borrower) return next(new AppError("Student not found", 404));

    // Check student doesn't already have this book active
    const existing = await Borrow.findOne({
      book: bookId,
      borrower: borrowerId,
      status: { $in: ["active", "overdue"] },
    });
    if (existing)
      return next(new AppError("Student already has an active borrow for this book", 400));

    // Create borrow
    const borrow = await Borrow.create({
      book: bookId,
      borrower: borrowerId,
      dueDate: new Date(dueDate),
      issuedBy: req.user._id,
      notes: notes || "",
    });

    await logActivity(borrowerId, "borrow", borrow._id);

    // Decrease available copies
    book.availableCopies -= 1;
    book.borrowCount = (book.borrowCount || 0) + 1;
    await book.save();

    // Populate for response
    await borrow.populate([
      { path: "book", select: "title author coverImage format" },
      { path: "borrower", select: "fullName name email studentId" },
      { path: "issuedBy", select: "fullName name" },
    ]);

    // Notify student via DB + socket
    await notifyBookBorrowed(borrowerId, { bookTitle: book.title, dueDate });

    // Send confirmation email to student
    sendBookBorrowedEmail(
      borrower.email,
      borrower.fullName || borrower.name,
      book.title,
      dueDate
    ).catch((err) => console.error("[BorrowController] book-borrowed email failed:", err.message));

    // Broadcast to admins for live dashboard
    broadcastToAdmins("borrow:issued", { borrowId: borrow._id, bookTitle: book.title });

    // ✅ Emit socket event for real-time updates
    socketEmitter.emitBorrowCreated(borrow);
    socketEmitter.emitDashboardStatsUpdated();

    res.status(201).json({ success: true, data: borrow });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// RETURN BOOK
// POST /api/admin/borrows/:id/return
// ─────────────────────────────────────────────────────────────────────────────
export const returnBook = async (req, res, next) => {
  try {
    const borrow = await Borrow.findById(req.params.id).populate("book borrower");
    if (!borrow) return next(new AppError("Borrow record not found", 404));
    if (borrow.status === "returned")
      return next(new AppError("This book has already been returned", 400));
    if (borrow.status === "lost")
      return next(new AppError("Cannot return a book marked as lost", 400));

    // Update borrow
    borrow.status = "returned";
    borrow.returnedAt = new Date();
    await borrow.save();
    await logActivity(borrow.borrower._id, "return", borrow._id);

    // Increase available copies
    await Book.findByIdAndUpdate(borrow.book._id, { $inc: { availableCopies: 1 } });

    // Notify student
    await notifyBookReturned(borrow.borrower._id, {
      bookTitle: borrow.book?.title,
    });
    
    broadcastToAdmins("borrow:returned", { borrowId: borrow._id });

    // ✅ Emit socket event for real-time updates
    socketEmitter.emitBorrowReturned(borrow);
    socketEmitter.emitDashboardStatsUpdated();
 

    res.json({ success: true, data: borrow });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// EXTEND DUE DATE
// PATCH /api/admin/borrows/:id/extend
// Body: { dueDate }
// ─────────────────────────────────────────────────────────────────────────────
export const extendDueDate = async (req, res, next) => {
  try {
    const { dueDate } = req.body;
    if (!dueDate) return next(new AppError("New due date is required", 400));

    const borrow = await Borrow.findById(req.params.id).populate("book borrower");
    if (!borrow) return next(new AppError("Borrow record not found", 404));
    if (!["active", "overdue"].includes(borrow.status))
      return next(new AppError("Can only extend active or overdue borrows", 400));

    const newDate = new Date(dueDate);
    if (newDate <= new Date())
      return next(new AppError("New due date must be in the future", 400));

    borrow.dueDate = newDate;
    borrow.status = "active"; // re-activate if was overdue
    await borrow.save();

    await notifyBookExtended(borrow.borrower._id, {
      bookTitle: borrow.book.title,
      dueDate: newDate
    });

    // ✅ Emit socket event for real-time updates
    socketEmitter.emitBorrowUpdated(borrow);

    res.json({ success: true, data: borrow });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// MARK LOST
// PATCH /api/admin/borrows/:id/lost
// ─────────────────────────────────────────────────────────────────────────────
export const markLost = async (req, res, next) => {
  try {
    const borrow = await Borrow.findById(req.params.id).populate("book borrower");
    if (!borrow) return next(new AppError("Borrow record not found", 404));
    if (borrow.status === "returned")
      return next(new AppError("Cannot mark a returned book as lost", 400));
    if (borrow.status === "lost")
      return next(new AppError("Already marked as lost", 400));

    borrow.status = "lost";
    await borrow.save();

    await notifyBookLost(borrow.borrower._id, { bookTitle: borrow.book.title });

    // ✅ Emit socket event for real-time updates
    socketEmitter.emitBorrowUpdated(borrow);

    res.json({ success: true, data: borrow });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// LIST ALL BORROWS (admin)
// GET /api/admin/borrows
// ─────────────────────────────────────────────────────────────────────────────
export const listBorrows = async (req, res, next) => {
  try {
    await syncOverdueStatus();

    const {
      page = 1,
      limit = 20,
      search = "",
      status,
      sortBy = "createdAt",
      sortDir = "desc",
    } = req.query;

    const filter = {};
    if (status && status !== "all") filter.status = status;

    // Search by book title or student name/id via population
    if (search.trim()) {
      const [bookIds, userIds] = await Promise.all([
        Book.find({ $text: { $search: search.trim() } }).distinct("_id"),
        User.find({
          $or: [
            { fullName: new RegExp(search.trim(), "i") },
            { name: new RegExp(search.trim(), "i") },
            { studentId: new RegExp(search.trim(), "i") },
            { email: new RegExp(search.trim(), "i") },
          ],
        }).distinct("_id"),
      ]);
      filter.$or = [{ book: { $in: bookIds } }, { borrower: { $in: userIds } }];
    }

    const skip = (Number(page) - 1) * Number(limit);
    const sort = { [sortBy]: sortDir === "asc" ? 1 : -1 };

    const [data, total] = await Promise.all([
      Borrow.find(filter)
        .populate("book", "title author coverImage format")
        .populate("borrower", "fullName name email studentId avatar")
        .populate("issuedBy", "fullName name")
        .sort(sort)
        .skip(skip)
        .limit(Number(limit)),
      Borrow.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// GET SINGLE BORROW (admin)
// GET /api/admin/borrows/:id
// ─────────────────────────────────────────────────────────────────────────────
export const getBorrow = async (req, res, next) => {
  try {
    const borrow = await Borrow.findById(req.params.id)
      .populate("book", "title author coverImage format shelfLocation")
      .populate("borrower", "fullName name email studentId avatar")
      .populate("issuedBy", "fullName name");

    if (!borrow) return next(new AppError("Borrow record not found", 404));
    res.json({ success: true, data: borrow });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// BORROW STATS (admin)
// GET /api/admin/borrows/stats
// ─────────────────────────────────────────────────────────────────────────────
export const getBorrowStats = async (req, res, next) => {
  try {
    await syncOverdueStatus();

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const [active, overdue, returnedToday, total] = await Promise.all([
      Borrow.countDocuments({ status: "active" }),
      Borrow.countDocuments({ status: "overdue" }),
      Borrow.countDocuments({ status: "returned", returnedAt: { $gte: todayStart } }),
      Borrow.countDocuments(),
    ]);

    res.json({ success: true, data: { active, overdue, returnedToday, total } });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// STUDENT — my borrows
// GET /api/borrows/my
// ─────────────────────────────────────────────────────────────────────────────
export const getMyBorrows = async (req, res, next) => {
  try {
    await syncOverdueStatus();

    const borrows = await Borrow.find({ borrower: req.user._id })
      .populate("book", "title author coverImage format shelfLocation")
      .populate("issuedBy", "fullName name")
      .sort({ createdAt: -1 });

    res.json({ success: true, data: borrows });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// SEARCH STUDENTS (for issue modal autocomplete)
// GET /api/admin/borrows/students?q=
// ─────────────────────────────────────────────────────────────────────────────
export const searchStudents = async (req, res, next) => {
  try {
    const { q = "" } = req.query;
    if (!q.trim()) return res.json({ success: true, data: [] });

    const regex = new RegExp(q.trim(), "i");
    const students = await User.find({
      role: "student",
      $or: [{ fullName: regex }, { name: regex }, { studentId: regex }, { email: regex }],
    })
      .select("_id fullName name email studentId avatar")
      .limit(10);

    res.json({ success: true, data: students });
  } catch (err) {
    next(err);
  }
};
