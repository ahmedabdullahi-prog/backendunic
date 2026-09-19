const formatAssetUrl = (value) => {
  if (!value) return null;
  if (/^(https?:)?\/\//i.test(value) || value.startsWith("/")) return value;
  return `/${value.replace(/^\/+/, "")}`;
};

export const formatUserForAdmin = (user) => {
  const fullName = user.fullName || user.name;
  const studentId = user.studentId || user.universityId || null;
  const accountStatus = user.accountStatus || user.status || "active";
  const emailVerified = Boolean(user.emailVerified || user.isVerified);
  const universityVerified = Boolean(user.universityVerified || user.isUniversityVerified);

  return {
    id: user._id.toString(),
    fullName,
    name: fullName,
    email: user.email,
    avatar: formatAssetUrl(user.avatar || user.photo),
    role: user.role,
    accountStatus,
    status: accountStatus,
    emailVerified,
    universityVerified,
    verified: universityVerified,
    joined: user.createdAt ? new Date(user.createdAt).toISOString().slice(0, 10) : "",
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
    deletedAt: user.deletedAt || null,
    studentId,
    semester: user.semester ?? null,
    department: user.department ?? null,
    gender: user.gender ?? null,
    lastLogin: user.lastLogin || null,
    provider: user.provider || "local",
  };
};

export const formatAuditLog = (log) => ({
  id: log._id.toString(),
  action: log.action,
  details: log.details || {},
  createdAt: log.createdAt,
  performedBy:
    log.performedBy && typeof log.performedBy === "object"
      ? {
        id: log.performedBy._id?.toString(),
        name: log.performedBy.fullName || log.performedBy.name,
        email: log.performedBy.email,
      }
      : null,
});

export const formatUniversityStudent = (doc) => ({
  id: doc._id.toString(),
  universityId: doc.universityId,
  studentId: doc.universityId,
  fullName: doc.fullName,
  gender: doc.gender,
  department: doc.department,
  semester: doc.semester,
  faculty: doc.faculty || "",
  status: doc.status || "active",
  email: doc.email || null,
  emailLinked: doc.emailLinked || null,
  isClaimed: Boolean(doc.isClaimed),
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

export const formatBook = (book) => ({
  id: book._id.toString(),
  title: book.title,
  author: book.author,
  category: book.category,
  isbn: book.isbn,
  quantity: book.quantity,
  available: book.availableCopies,
  copies: book.quantity,
  location: book.location,
  coverImage: book.coverImage,
  description: book.description,
  type: book.type,
});

export const formatBookReservation = (r) => {
  const user = r.user;
  const book = r.book;
  return {
    id: r._id.toString(),
    student: typeof user === "object" ? user?.name : "",
    studentId: typeof user === "object" ? user?.universityId : "",
    book: typeof book === "object" ? book?.title : "",
    bookId: typeof book === "object" ? book?._id?.toString() : book,
    status: r.status,
    reservedAt: r.reservedAt,
    expiresAt: r.expiresAt,
    returnedAt: r.returnedAt,
    qrCode: r.qrCode,
  };
};

// Extended formatter with full student and reservation details
export const formatBookReservationExtended = (r) => {
  const user = r.user;
  const uniStudent = typeof user === "object" ? user.universityStudentId : null;
  const book = r.book;

  return {
    id: r._id.toString(),
    userId: typeof user === "object" ? user._id?.toString() : "",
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
    approvedBy: r.approvedBy ? (typeof r.approvedBy === "object" ? { id: r.approvedBy._id?.toString(), name: r.approvedBy.name } : null) : null,
    rejectedAt: r.rejectedAt,
    rejectedBy: r.rejectedBy ? (typeof r.rejectedBy === "object" ? { id: r.rejectedBy._id?.toString(), name: r.rejectedBy.name } : null) : null,
    rejectionReason: r.rejectionReason,
    expiresAt: r.expiresAt,
    borrowedAt: r.borrowedAt,
    dueDate: r.dueDate,
    returnedAt: r.returnedAt,
    qrCode: r.qrCode,
    qrScannedAt: r.qrScannedAt,
  };
};

export const formatSeatReservation = (r) => {
  const user = r.user;
  const seat = r.seat;
  const start = new Date(r.startTime);
  const end = new Date(r.endTime);
  return {
    id: r._id.toString(),
    student: typeof user === "object" ? user?.name : "",
    seat: typeof seat === "object" ? String(seat?.seatNumber ?? "") : "",
    timeSlot: `${start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })} – ${end.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}`,
    date: start.toISOString().slice(0, 10),
    status: r.status,
  };
};
