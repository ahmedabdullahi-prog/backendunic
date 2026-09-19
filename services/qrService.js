import QRLog from "../model/QRLog.js";
import BookReservation from "../model/BookReservation.js";
import { AppError } from "../utils/AppError.js";
import { parsePaginationQuery, buildPaginationMeta } from "../utils/pagination.js";

export const processQrScan = async ({ qrCode, action, adminId }) => {
  if (!["checkin", "checkout"].includes(action)) {
    throw new AppError("Action must be checkin or checkout", 400);
  }

  const reservation = await BookReservation.findOne({ qrCode })
    .populate("user", "name email universityId")
    .populate("book", "title author availableCopies quantity");

  if (!reservation) throw new AppError("Invalid QR code", 404);

  if (action === "checkin") {
    if (!["approved", "pending"].includes(reservation.status)) {
      throw new AppError(`Cannot check in reservation with status: ${reservation.status}`, 400);
    }
    if (reservation.book.availableCopies < 1) {
      throw new AppError("No copies available", 400);
    }
    reservation.status = "borrowed";
    reservation.book.availableCopies -= 1;
    await reservation.book.save();
  }

  if (action === "checkout") {
    if (reservation.status !== "borrowed") {
      throw new AppError("Reservation is not currently borrowed", 400);
    }
    reservation.status = "returned";
    reservation.returnedAt = new Date();
    reservation.book.availableCopies = Math.min(
      reservation.book.quantity,
      reservation.book.availableCopies + 1
    );
    await reservation.book.save();
  }

  await reservation.save();

  await QRLog.create({
    user: reservation.user._id,
    book: reservation.book._id,
    reservation: reservation._id,
    action,
    admin: adminId,
  });

  return {
    success: true,
    action,
    student: reservation.user.name,
    studentId: reservation.user.universityId,
    book: reservation.book.title,
    status: reservation.status,
    qrCode: reservation.qrCode,
  };
};

export const getQrStats = async () => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const [todayCount, lastLog] = await Promise.all([
    QRLog.countDocuments({ timestamp: { $gte: today } }),
    QRLog.findOne()
      .sort({ timestamp: -1 })
      .populate("user", "name universityId"),
  ]);

  return {
    checkInsToday: todayCount,
    lastScan: lastLog
      ? {
          studentId: lastLog.user?.universityId || "",
          name: lastLog.user?.name || "",
          action: lastLog.action,
          at: lastLog.timestamp,
        }
      : null,
  };
};

export const listQrLogs = async (query) => {
  const { page, limit, skip } = parsePaginationQuery(query);
  const [logs, total] = await Promise.all([
    QRLog.find()
      .populate("user", "name universityId")
      .populate("book", "title")
      .populate("admin", "name")
      .sort({ timestamp: -1 })
      .skip(skip)
      .limit(limit),
    QRLog.countDocuments(),
  ]);

  return {
    data: logs.map((log) => ({
      id: log._id.toString(),
      student: log.user?.name,
      studentId: log.user?.universityId,
      book: log.book?.title,
      action: log.action,
      timestamp: log.timestamp,
      admin: log.admin?.name,
    })),
    pagination: buildPaginationMeta(total, page, limit),
  };
};
