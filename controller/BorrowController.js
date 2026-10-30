import Borrow from "../model/Borrow.js";
import Book from "../model/Book.js";
import User from "../model/User.js";
import Registry from "../model/Registry.js";
import AuditLog from "../model/AuditLog.js";
import { AppError } from "../utils/AppError.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import { notifyBookReturned, notifyBookBorrowed, notifyBookExtended, notifyBookLost } from "../services/notificationService.js";
import { sendBookBorrowedEmail } from "../services/emailService.js";
import { logActivity } from "../services/activityLogService.js";

const broadcastToUser = () => { };
const broadcastToAdmins = () => { };
const SOCKET_EVENTS = { NOTIFICATION: "notification:new" };

const recordBorrowAudit = async ({ userId, performedBy, action, details }) => {
  try {
    await AuditLog.create({ userId, performedBy, action, details });
  } catch (error) {
    console.error("[BorrowController] audit log failed:", error.message);
  }
};

const getActiveStudentRegistry = async (user) => {
  if (
    !user ||
    user.role !== "student" ||
    user.status !== "active" ||
    user.accountStatus !== "active" ||
    user.isUniversityVerified !== true
  ) {
    return null;
  }

  const registry = await Registry.findOne({
    claimedBy: user._id,
    isClaimed: true,
    role: "student",
    status: "active",
  }).select("_id universityId");
  const universityId = String(user.universityId || "").trim().toUpperCase();
  if (
    !registry ||
    (universityId &&
      universityId !== String(registry.universityId || "").trim().toUpperCase())
  ) {
    return null;
  }
  return registry;
};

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

    const parsedDueDate = new Date(dueDate);
    if (!dueDate || Number.isNaN(parsedDueDate.getTime()) || parsedDueDate <= new Date()) {
      throw new AppError("A valid future due date is required", 400);
    }

    const borrower = await User.findById(borrowerId)
      .select("_id fullName name email role status accountStatus isUniversityVerified universityId");
    if (!borrower || borrower.role !== "student") {
      throw new AppError("Student not found", 404);
    }
    const registry = await getActiveStudentRegistry(borrower);
    if (!registry) {
      throw new AppError("Student must have an active University Registry record", 403);
    }

    // Check student doesn't already have this book active
    const existing = await Borrow.findOne({
      book: bookId,
      borrower: borrowerId,
      status: { $in: ["active", "overdue"] },
    });
    if (existing) {
      throw new AppError("Student already has an active borrow for this book", 409);
    }

    const originalBook = await Book.findById(bookId).select("format status availableCopies");
    if (!originalBook) throw new AppError("Book not found", 404);
    if (originalBook.format === "ebook") {
      throw new AppError("E-books cannot be borrowed physically", 400);
    }
    if (originalBook.status !== "active") {
      throw new AppError("Book is not available for borrowing", 400);
    }

    const book = await Book.findOneAndUpdate(
      {
        _id: bookId,
        format: { $in: ["physical", "both"] },
        status: "active",
        availableCopies: { $gt: 0 },
      },
      { $inc: { availableCopies: -1, borrowCount: 1 } },
      { returnDocument: "after" }
    );
    if (!book) throw new AppError("No copies available", 409);

    let borrow;
    try {
      borrow = await Borrow.create({
        book: bookId,
        borrower: borrowerId,
        dueDate: parsedDueDate,
        issuedBy: req.user._id,
        activeBorrow: true,
        notes: notes || "",
      });
    } catch (error) {
      await Book.findByIdAndUpdate(bookId, {
        $inc: { availableCopies: 1, borrowCount: -1 },
      });
      if (error.code === 11000) {
        throw new AppError("Student already has an active borrow for this book", 409);
      }
      throw error;
    }

    await recordBorrowAudit({
      userId: borrowerId,
      performedBy: req.user._id,
      action: "book_borrowed",
      details: { borrowId: borrow._id, bookId, borrowerId, dueDate: parsedDueDate },
    });

    await logActivity(borrowerId, "borrow", borrow._id);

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
    const currentBorrow = await Borrow.findById(req.params.id).populate("book");
    if (!currentBorrow) throw new AppError("Borrow record not found", 404);
    if (currentBorrow.status === "returned") {
      throw new AppError("This book has already been returned", 400);
    }
    if (currentBorrow.status === "lost") {
      throw new AppError("Cannot return a book marked as lost", 400);
    }

    const borrowerId = currentBorrow.borrower?._id ?? currentBorrow.borrower ?? null;
    const bookId = currentBorrow.book?._id ?? currentBorrow.book ?? null;
    const returnedAt = new Date();
    const borrow = await Borrow.findOneAndUpdate(
      {
        _id: currentBorrow._id,
        status: { $in: ["active", "overdue"] },
      },
      {
        $set: {
          status: "returned",
          returnedAt,
          returnedBy: req.user._id,
          activeBorrow: false,
        },
      },
      { returnDocument: "after" }
    ).populate("book");

    if (!borrow) throw new AppError("This borrow is no longer active", 409);

    if (bookId) {
      await Book.findOneAndUpdate(
        {
          _id: bookId,
          $expr: { $lt: ["$availableCopies", "$totalCopies"] },
        },
        { $inc: { availableCopies: 1 } }
      );
    }

    await recordBorrowAudit({
      userId: borrowerId,
      performedBy: req.user._id,
      action: "book_returned",
      details: { borrowId: borrow._id, bookId, returnedAt },
    });

    if (borrowerId) {
      try {
        await logActivity(borrowerId, "return", borrow._id);
      } catch (error) {
        console.error("[BorrowController] return activity log failed:", error.message);
      }

      try {
        const borrower = await User.findById(borrowerId).select("_id");
        if (borrower) {
          await notifyBookReturned(borrowerId, {
            bookTitle: borrow.book?.title,
          });
        }
      } catch (error) {
        console.error("[BorrowController] return notification failed:", error.message);
      }
    }
    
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
    await recordBorrowAudit({
      userId: borrow.borrower._id,
      performedBy: req.user._id,
      action: "book_borrow_extended",
      details: { borrowId: borrow._id, dueDate: newDate },
    });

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
    const currentBorrow = await Borrow.findById(req.params.id).populate("book borrower");
    if (!currentBorrow) throw new AppError("Borrow record not found", 404);
    if (currentBorrow.status === "returned") {
      throw new AppError("Cannot mark a returned book as lost", 400);
    }
    if (currentBorrow.status === "lost") {
      throw new AppError("Already marked as lost", 400);
    }

    const lostAt = new Date();
    const borrow = await Borrow.findOneAndUpdate(
      {
        _id: currentBorrow._id,
        status: { $in: ["active", "overdue"] },
      },
      {
        $set: {
          status: "lost",
          lostAt,
          lostBy: req.user._id,
          activeBorrow: false,
        },
      },
      { returnDocument: "after" }
    ).populate("book borrower");
    if (!borrow) throw new AppError("This borrow is no longer active", 409);

    await recordBorrowAudit({
      userId: borrow.borrower._id,
      performedBy: req.user._id,
      action: "book_marked_lost",
      details: { borrowId: borrow._id, bookId: borrow.book._id, lostAt },
    });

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
      status: "active",
      accountStatus: "active",
      isUniversityVerified: true,
      $or: [{ fullName: regex }, { name: regex }, { studentId: regex }, { email: regex }],
    })
      .select("_id fullName name email studentId avatar")
      .limit(10);

    const registryRows = await Registry.find({
      claimedBy: { $in: students.map((student) => student._id) },
      isClaimed: true,
      role: "student",
      status: "active",
    }).select("claimedBy universityId");
    const activeRegistryIds = new Set(
      registryRows
        .filter((registry) => {
          const student = students.find((row) => String(row._id) === String(registry.claimedBy));
          const universityId = String(student?.universityId || "").trim().toUpperCase();
          return !universityId ||
            universityId === String(registry.universityId || "").trim().toUpperCase();
        })
        .map((registry) => String(registry.claimedBy))
    );
    res.json({
      success: true,
      data: students.filter((student) => activeRegistryIds.has(String(student._id))),
    });
  } catch (err) {
    next(err);
  }
};
