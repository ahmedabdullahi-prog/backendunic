import crypto from "crypto";
import Book from "../model/Book.js";
import BookReservation from "../model/BookReservation.js";
import User from "../model/User.js";
import UniversityStudent from "../model/UniversityStudent.js";
import { AppError } from "../utils/AppError.js";
import { parsePaginationQuery, buildPaginationMeta } from "../utils/pagination.js";
import { buildSearchQuery, pickAllowedFilters } from "../utils/queryBuilder.js";
import { formatBookReservation } from "../utils/formatters.js";

// ─────────────────────────────────────────────────────────────────────────────
// Automatic expiration check
// ─────────────────────────────────────────────────────────────────────────────
export const checkAndExpireReservations = async () => {
  const now = new Date();
  await BookReservation.updateMany(
    {
      status: "active",
      expiresAt: { $lte: now },
    },
    {
      status: "expired",
    }
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// LIST with comprehensive filtering
// ─────────────────────────────────────────────────────────────────────────────
export const listBookReservations = async (query) => {
  // Check and expire old reservations
  await checkAndExpireReservations();

  const { page, limit, skip } = parsePaginationQuery(query);
  const statusFilter = pickAllowedFilters(query, { status: "status" });

  let filter = { ...statusFilter };

  if (query.userId) {
    filter.user = query.userId;
  }

  // Filter by date range
  if (query.fromDate || query.toDate) {
    filter.reservedAt = {};
    if (query.fromDate) filter.reservedAt.$gte = new Date(query.fromDate);
    if (query.toDate) filter.reservedAt.$lte = new Date(query.toDate);
  }

  // Search in user name, email, universityId, book title, author
  if (query.search?.trim()) {
    const users = await User.find(
      buildSearchQuery(query.search, ["name", "email", "universityId"])
    ).select("_id");
    const books = await Book.find(
      buildSearchQuery(query.search, ["title", "author"])
    ).select("_id");
    filter.$or = [
      { user: { $in: users.map((u) => u._id) } },
      { book: { $in: books.map((b) => b._id) } },
    ];
  }

  const [rows, total] = await Promise.all([
    BookReservation.find(filter)
      .populate({
        path: "user",
        select: "name email universityId universityStudentId",
        populate: {
          path: "universityStudentId",
          select: "fullName department semester",
        },
      })
      .populate("book", "title author isbn")
      .populate("approvedBy", "name role")
      .populate("rejectedBy", "name role")
      .sort({ reservedAt: -1 })
      .skip(skip)
      .limit(limit),
    BookReservation.countDocuments(filter),
  ]);

  return {
    data: rows.map((r) => formatBookReservationFull(r)),
    pagination: buildPaginationMeta(total, page, limit),
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// CREATE reservation
// ─────────────────────────────────────────────────────────────────────────────
export const createBookReservation = async ({ userId, bookId, expiresAt }) => {
  const user = await User.findById(userId);
  if (!user?.isUniversityVerified) {
    throw new AppError("University verification required", 403);
  }

  const book = await Book.findById(bookId);
  if (!book) throw new AppError("Book not found", 404);
  if (book.availableCopies < 1) {
    throw new AppError("No copies available", 400);
  }

  const active = await BookReservation.findOne({
    user: userId,
    book: bookId,
    status: { $in: ["pending", "active", "approved", "borrowed"] },
  });
  if (active) throw new AppError("You already have an active reservation for this book", 409);

  const reservation = await BookReservation.create({
    user: userId,
    book: bookId,
    expiresAt: expiresAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });

  await reservation.populate({
    path: "user",
    select: "name email universityId universityStudentId",
    populate: {
      path: "universityStudentId",
      select: "fullName department semester",
    },
  });
  await reservation.populate("book", "title author isbn");

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN: Approve reservation
// ─────────────────────────────────────────────────────────────────────────────
export const approveReservation = async (reservationId, adminId) => {
  const reservation = await BookReservation.findById(reservationId);
  if (!reservation) throw new AppError("Reservation not found", 404);

  if (reservation.status !== "pending") {
    throw new AppError(
      `Cannot approve reservation with status "${reservation.status}"`,
      400
    );
  }

  reservation.status = "active";
  reservation.approvedBy = adminId;
  reservation.approvedAt = new Date();

  // Generate QR code if not exists
  if (!reservation.qrCode) {
    reservation.qrCode = `QR-${crypto.randomUUID()}`;
  }

  // Set default due date if not set
  if (!reservation.expiresAt) {
    reservation.expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  }

  await reservation.save();
  await reservation.populate({
    path: "user",
    select: "name email universityId universityStudentId",
    populate: {
      path: "universityStudentId",
      select: "fullName department semester",
    },
  });
  await reservation.populate("book", "title author isbn");
  await reservation.populate("approvedBy", "name role");

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN: Reject reservation
// ─────────────────────────────────────────────────────────────────────────────
export const rejectReservation = async (reservationId, reason, adminId) => {
  const reservation = await BookReservation.findById(reservationId);
  if (!reservation) throw new AppError("Reservation not found", 404);

  if (reservation.status !== "pending") {
    throw new AppError(
      `Cannot reject reservation with status "${reservation.status}"`,
      400
    );
  }

  reservation.status = "rejected";
  reservation.rejectionReason = reason || "Rejected by admin";
  reservation.rejectedBy = adminId;
  reservation.rejectedAt = new Date();

  await reservation.save();
  await reservation.populate({
    path: "user",
    select: "name email universityId universityStudentId",
    populate: {
      path: "universityStudentId",
      select: "fullName department semester",
    },
  });
  await reservation.populate("book", "title author isbn");
  await reservation.populate("rejectedBy", "name role");

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// Mark as borrowed
// ─────────────────────────────────────────────────────────────────────────────
export const markAsBorrowed = async (reservationId) => {
  const reservation = await BookReservation.findById(reservationId).populate("book");
  if (!reservation) throw new AppError("Reservation not found", 404);

  if (reservation.status !== "active") {
    throw new AppError(
      `Can only borrow active reservations. Current status: "${reservation.status}"`,
      400
    );
  }

  // Check book availability
  if (reservation.book.availableCopies < 1) {
    throw new AppError("No copies available for borrowing", 400);
  }

  reservation.status = "borrowed";
  reservation.borrowedAt = new Date();
  reservation.book.availableCopies -= 1;

  // Set due date (14 days from now if not already set)
  if (!reservation.dueDate) {
    reservation.dueDate = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  }

  await reservation.book.save();
  await reservation.save();

  await reservation.populate({
    path: "user",
    select: "name email universityId universityStudentId",
    populate: {
      path: "universityStudentId",
      select: "fullName department semester",
    },
  });
  await reservation.populate("book", "title author isbn");

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// Mark as returned
// ─────────────────────────────────────────────────────────────────────────────
export const markAsReturned = async (reservationId) => {
  const reservation = await BookReservation.findById(reservationId).populate("book");
  if (!reservation) throw new AppError("Reservation not found", 404);

  if (reservation.status !== "borrowed") {
    throw new AppError(
      `Can only mark borrowed items as returned. Current status: "${reservation.status}"`,
      400
    );
  }

  reservation.status = "returned";
  reservation.returnedAt = new Date();
  reservation.book.availableCopies = Math.min(
    reservation.book.quantity,
    reservation.book.availableCopies + 1
  );

  await reservation.book.save();
  await reservation.save();

  await reservation.populate({
    path: "user",
    select: "name email universityId universityStudentId",
    populate: {
      path: "universityStudentId",
      select: "fullName department semester",
    },
  });
  await reservation.populate("book", "title author isbn");

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// STUDENT: Cancel reservation
// ─────────────────────────────────────────────────────────────────────────────
export const cancelReservation = async (reservationId, userId) => {
  const reservation = await BookReservation.findById(reservationId).populate("book");
  if (!reservation) throw new AppError("Reservation not found", 404);

  // Check ownership
  if (reservation.user.toString() !== userId.toString()) {
    throw new AppError("You can only cancel your own reservations", 403);
  }

  // Can only cancel if pending or active, not if already borrowed
  if (!["pending", "active"].includes(reservation.status)) {
    throw new AppError(
      `Cannot cancel reservation with status "${reservation.status}". You can only cancel pending or active reservations.`,
      400
    );
  }

  reservation.status = "cancelled";

  await reservation.save();
  await reservation.populate({
    path: "user",
    select: "name email universityId universityStudentId",
    populate: {
      path: "universityStudentId",
      select: "fullName department semester",
    },
  });
  await reservation.populate("book", "title author isbn");

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN: Cancel reservation with reason
// ─────────────────────────────────────────────────────────────────────────────
export const adminCancelReservation = async (reservationId, reason, adminId) => {
  const reservation = await BookReservation.findById(reservationId).populate("book");
  if (!reservation) throw new AppError("Reservation not found", 404);

  // If borrowed, return the book count
  if (reservation.status === "borrowed") {
    reservation.book.availableCopies = Math.min(
      reservation.book.quantity,
      reservation.book.availableCopies + 1
    );
    await reservation.book.save();
  }

  reservation.status = "cancelled";
  reservation.rejectionReason = reason || "Cancelled by admin";
  reservation.rejectedBy = adminId;
  reservation.rejectedAt = new Date();

  await reservation.save();
  await reservation.populate({
    path: "user",
    select: "name email universityId universityStudentId",
    populate: {
      path: "universityStudentId",
      select: "fullName department semester",
    },
  });
  await reservation.populate("book", "title author isbn");

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// Update status - consolidated method for backward compatibility
// ─────────────────────────────────────────────────────────────────────────────
export const updateBookReservationStatus = async (id, status, adminId = null) => {
  const allowed = ["pending", "active", "approved", "borrowed", "returned", "cancelled", "rejected", "expired"];
  if (!allowed.includes(status)) throw new AppError("Invalid status", 400);

  const reservation = await BookReservation.findById(id).populate("book");
  if (!reservation) throw new AppError("Reservation not found", 404);

  const prevStatus = reservation.status;
  reservation.status = status;

  // Handle QR code generation
  if (["active", "approved", "borrowed"].includes(status) && !reservation.qrCode) {
    reservation.qrCode = `QR-${crypto.randomUUID()}`;
  }

  // Handle book copy counting
  if (status === "borrowed" && prevStatus !== "borrowed") {
    if (reservation.book.availableCopies < 1) {
      throw new AppError("No copies available", 400);
    }
    reservation.book.availableCopies -= 1;
    reservation.borrowedAt = new Date();
    await reservation.book.save();
  }

  if (status === "returned" && prevStatus === "borrowed") {
    reservation.returnedAt = new Date();
    reservation.book.availableCopies = Math.min(
      reservation.book.quantity,
      reservation.book.availableCopies + 1
    );
    await reservation.book.save();
  }

  if (status === "cancelled") {
    if (prevStatus === "borrowed") {
      reservation.book.availableCopies = Math.min(
        reservation.book.quantity,
        reservation.book.availableCopies + 1
      );
      await reservation.book.save();
    }
    if (adminId) {
      reservation.rejectedBy = adminId;
      reservation.rejectedAt = new Date();
    }
  }

  await reservation.save();
  await reservation.populate({
    path: "user",
    select: "name email universityId universityStudentId",
    populate: {
      path: "universityStudentId",
      select: "fullName department semester",
    },
  });
  await reservation.populate("book", "title author isbn");

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// DELETE reservation
// ─────────────────────────────────────────────────────────────────────────────
export const deleteBookReservation = async (id) => {
  const reservation = await BookReservation.findById(id).populate("book");
  if (!reservation) throw new AppError("Reservation not found", 404);

  // Return book count if was borrowed
  if (reservation.status === "borrowed") {
    reservation.book.availableCopies = Math.min(
      reservation.book.quantity,
      reservation.book.availableCopies + 1
    );
    await reservation.book.save();
  }

  await reservation.deleteOne();
  return true;
};

// ─────────────────────────────────────────────────────────────────────────────
// Get single reservation
// ─────────────────────────────────────────────────────────────────────────────
export const getReservationById = async (id) => {
  const reservation = await BookReservation.findById(id)
    .populate({
      path: "user",
      select: "name email universityId universityStudentId",
      populate: {
        path: "universityStudentId",
        select: "fullName department semester",
      },
    })
    .populate("book", "title author isbn description")
    .populate("approvedBy", "name role")
    .populate("rejectedBy", "name role");

  if (!reservation) throw new AppError("Reservation not found", 404);

  return formatBookReservationFull(reservation);
};

// ─────────────────────────────────────────────────────────────────────────────
// Bulk operations
// ─────────────────────────────────────────────────────────────────────────────
export const bulkApproveReservations = async (reservationIds, adminId) => {
  const result = await BookReservation.updateMany(
    { _id: { $in: reservationIds }, status: "pending" },
    {
      $set: {
        status: "active",
        approvedBy: adminId,
        approvedAt: new Date(),
      },
    }
  );
  return result;
};

export const bulkRejectReservations = async (reservationIds, reason, adminId) => {
  const result = await BookReservation.updateMany(
    { _id: { $in: reservationIds }, status: "pending" },
    {
      $set: {
        status: "rejected",
        rejectionReason: reason || "Rejected by admin",
        rejectedBy: adminId,
        rejectedAt: new Date(),
      },
    }
  );
  return result;
};

// ─────────────────────────────────────────────────────────────────────────────
// Helper: Full formatter with all fields
// ─────────────────────────────────────────────────────────────────────────────
function formatBookReservationFull(r) {
  const user = r.user;
  const uniStudent = typeof user === "object" ? user.universityStudentId : null;
  const book = r.book;

  return {
    id: r._id.toString(),
    userId: typeof user === "object" ? user._id.toString() : "",
    student: typeof user === "object" ? user?.name : "",
    studentId: typeof user === "object" ? user?.universityId : "",
    studentFullName: typeof uniStudent === "object" ? uniStudent?.fullName : "",
    department: typeof uniStudent === "object" ? uniStudent?.department : "",
    semester: typeof uniStudent === "object" ? uniStudent?.semester : null,
    book: typeof book === "object" ? book?.title : "",
    bookId: typeof book === "object" ? book?._id?.toString() : book,
    author: typeof book === "object" ? book?.author : "",
    isbn: typeof book === "object" ? book?.isbn : "",
    status: r.status,
    reservedAt: r.reservedAt,
    approvedAt: r.approvedAt,
    approvedBy: r.approvedBy
      ? typeof r.approvedBy === "object"
        ? { id: r.approvedBy._id.toString(), name: r.approvedBy.name }
        : null
      : null,
    rejectedAt: r.rejectedAt,
    rejectedBy: r.rejectedBy
      ? typeof r.rejectedBy === "object"
        ? { id: r.rejectedBy._id.toString(), name: r.rejectedBy.name }
        : null
      : null,
    rejectionReason: r.rejectionReason,
    expiresAt: r.expiresAt,
    borrowedAt: r.borrowedAt,
    returnedAt: r.returnedAt,
    dueDate: r.dueDate,
    qrCode: r.qrCode,
    qrScannedAt: r.qrScannedAt,
  };
}
