import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  borrow: { findOne: vi.fn(), create: vi.fn(), findById: vi.fn(), findOneAndUpdate: vi.fn() },
  book: { findById: vi.fn(), findOneAndUpdate: vi.fn(), findByIdAndUpdate: vi.fn() },
  user: { findById: vi.fn(), find: vi.fn() },
  registry: { findOne: vi.fn(), find: vi.fn() },
  auditLog: { create: vi.fn() },
  logActivity: vi.fn(),
  notifyBookReturned: vi.fn(),
  notifyBookBorrowed: vi.fn(),
  notifyBookExtended: vi.fn(),
  notifyBookLost: vi.fn(),
  sendBookBorrowedEmail: vi.fn(),
  emitBorrowCreated: vi.fn(),
  emitBorrowReturned: vi.fn(),
  emitBorrowUpdated: vi.fn(),
  emitDashboardStatsUpdated: vi.fn(),
}));

vi.mock("../model/Borrow.js", () => ({ default: mocks.borrow }));
vi.mock("../model/Book.js", () => ({ default: mocks.book }));
vi.mock("../model/User.js", () => ({ default: mocks.user }));
vi.mock("../model/Registry.js", () => ({ default: mocks.registry }));
vi.mock("../model/AuditLog.js", () => ({ default: mocks.auditLog }));
vi.mock("../services/activityLogService.js", () => ({ logActivity: mocks.logActivity }));
vi.mock("../services/notificationService.js", () => ({
  notifyBookReturned: mocks.notifyBookReturned,
  notifyBookBorrowed: mocks.notifyBookBorrowed,
  notifyBookExtended: mocks.notifyBookExtended,
  notifyBookLost: mocks.notifyBookLost,
}));
vi.mock("../services/emailService.js", () => ({ sendBookBorrowedEmail: mocks.sendBookBorrowedEmail }));
vi.mock("../socket/socketEmitter.js", () => ({
  socketEmitter: {
    emitBorrowCreated: mocks.emitBorrowCreated,
    emitBorrowReturned: mocks.emitBorrowReturned,
    emitBorrowUpdated: mocks.emitBorrowUpdated,
    emitDashboardStatsUpdated: mocks.emitDashboardStatsUpdated,
  },
}));

const { issueBook, returnBook, searchStudents } = await import("../controller/BorrowController.js");

const staffId = "507f1f77bcf86cd799439099";
const studentId = "507f1f77bcf86cd799439011";
const bookId = "507f1f77bcf86cd799439012";
const borrowId = "507f1f77bcf86cd799439013";
const activeStudent = {
  _id: studentId,
  role: "student",
  status: "active",
  accountStatus: "active",
  isUniversityVerified: true,
  universityId: "UNI-100",
  email: "student@example.test",
  name: "Student",
};
const activeRegistry = { _id: "registry-1", universityId: "UNI-100" };
const activeBook = { _id: bookId, title: "Test Book", author: "Author" };
const makeResponse = () => ({ status: vi.fn().mockReturnThis(), json: vi.fn() });
const makeBorrow = () => ({
  _id: borrowId,
  book: activeBook,
  borrower: activeStudent,
  populate: vi.fn().mockResolvedValue(undefined),
});

describe("physical library borrows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user.findById.mockReturnValue({
      select: vi.fn().mockResolvedValue(activeStudent),
    });
    mocks.registry.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(activeRegistry),
    });
    mocks.registry.find.mockReturnValue({
      select: vi.fn().mockResolvedValue([{
        claimedBy: studentId,
        universityId: "UNI-100",
      }]),
    });
    mocks.borrow.findOne.mockResolvedValue(null);
    mocks.book.findById.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        format: "physical",
        status: "active",
        availableCopies: 1,
      }),
    });
    mocks.book.findOneAndUpdate.mockResolvedValue(activeBook);
    mocks.auditLog.create.mockResolvedValue({});
    mocks.logActivity.mockResolvedValue({});
    mocks.sendBookBorrowedEmail.mockResolvedValue(undefined);
  });

  it("atomically reserves a copy and issues only to a verified Registry-backed student", async () => {
    const borrow = makeBorrow();
    mocks.borrow.create.mockResolvedValue(borrow);
    const res = makeResponse();
    const next = vi.fn();

    await issueBook(
      {
        body: { bookId, borrowerId: studentId, dueDate: "2027-01-01T00:00:00.000Z" },
        user: { _id: staffId },
      },
      res,
      next
    );

    expect(next).not.toHaveBeenCalled();
    expect(mocks.book.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ availableCopies: { $gt: 0 }, format: { $in: ["physical", "both"] } }),
      { $inc: { availableCopies: -1, borrowCount: 1 } },
      { returnDocument: "after" }
    );
    expect(mocks.registry.findOne).toHaveBeenCalledWith({
      claimedBy: studentId,
      isClaimed: true,
      role: "student",
      status: "active",
    });
    expect(mocks.borrow.create).toHaveBeenCalledWith(expect.objectContaining({
      book: bookId,
      borrower: studentId,
      issuedBy: staffId,
      activeBorrow: true,
    }));
    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      action: "book_borrowed",
      performedBy: staffId,
      userId: studentId,
    }));
  });

  it("rejects a borrower without an active Registry link before changing stock", async () => {
    mocks.registry.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(null),
    });
    const next = vi.fn();

    await issueBook(
      {
        body: { bookId, borrowerId: studentId, dueDate: "2027-01-01T00:00:00.000Z" },
        user: { _id: staffId },
      },
      makeResponse(),
      next
    );

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    expect(mocks.book.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mocks.borrow.create).not.toHaveBeenCalled();
  });

  it("returns an active borrow once, recording the return actor and atomically capping stock", async () => {
    const currentBorrow = { _id: borrowId, status: "active", book: activeBook, borrower: activeStudent };
    const returnedBorrow = { ...currentBorrow, status: "returned" };
    mocks.borrow.findById.mockReturnValue({
      populate: vi.fn().mockResolvedValue(currentBorrow),
    });
    mocks.borrow.findOneAndUpdate.mockReturnValue({
      populate: vi.fn().mockResolvedValue(returnedBorrow),
    });

    const res = makeResponse();
    const next = vi.fn();
    await returnBook(
      { params: { id: borrowId }, user: { _id: staffId } },
      res,
      next
    );

    expect(next).not.toHaveBeenCalled();
    expect(mocks.borrow.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: { $in: ["active", "overdue"] } }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "returned",
          returnedBy: staffId,
          activeBorrow: false,
        }),
      }),
      { returnDocument: "after" }
    );
    expect(mocks.book.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ $expr: { $lt: ["$availableCopies", "$totalCopies"] } }),
      { $inc: { availableCopies: 1 } }
    );
    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      action: "book_returned",
      performedBy: staffId,
    }));
  });

  it("rejects duplicate returns without restoring a second copy", async () => {
    mocks.borrow.findById.mockReturnValue({
      populate: vi.fn().mockResolvedValue({
        _id: borrowId,
        status: "returned",
        book: activeBook,
        borrower: activeStudent,
      }),
    });
    const next = vi.fn();

    await returnBook(
      { params: { id: borrowId }, user: { _id: staffId } },
      makeResponse(),
      next
    );

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
    expect(mocks.borrow.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mocks.book.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("increments inventory only for the concurrent return that wins the status transition", async () => {
    const activeBorrow = {
      _id: borrowId,
      status: "active",
      book: activeBook,
      borrower: studentId,
    };
    mocks.borrow.findById.mockReturnValue({
      populate: vi.fn().mockResolvedValue(activeBorrow),
    });
    mocks.borrow.findOneAndUpdate
      .mockReturnValueOnce({
        populate: vi.fn().mockResolvedValue({ ...activeBorrow, status: "returned" }),
      })
      .mockReturnValueOnce({
        populate: vi.fn().mockResolvedValue(null),
      });

    const firstNext = vi.fn();
    const secondNext = vi.fn();
    await Promise.all([
      returnBook(
        { params: { id: borrowId }, user: { _id: staffId } },
        makeResponse(),
        firstNext
      ),
      returnBook(
        { params: { id: borrowId }, user: { _id: staffId } },
        makeResponse(),
        secondNext
      ),
    ]);

    expect(mocks.borrow.findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(mocks.book.findOneAndUpdate).toHaveBeenCalledOnce();
    expect(mocks.auditLog.create).toHaveBeenCalledTimes(1);
    expect(firstNext).not.toHaveBeenCalled();
    expect(secondNext).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409 }));
  });

  it("returns an existing loan when the borrower account is suspended and Registry eligibility is gone", async () => {
    mocks.borrow.findById.mockReturnValue({
      populate: vi.fn().mockResolvedValue({
        _id: borrowId,
        status: "active",
        book: activeBook,
        borrower: activeStudent,
      }),
    });
    mocks.user.findById.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: studentId,
        status: "suspended",
        accountStatus: "suspended",
        isUniversityVerified: false,
      }),
    });
    const next = vi.fn();
    const res = makeResponse();

    await returnBook(
      { params: { id: borrowId }, user: { _id: staffId } },
      res,
      next
    );

    expect(next).not.toHaveBeenCalled();
    expect(mocks.registry.findOne).not.toHaveBeenCalled();
    expect(mocks.borrow.findOneAndUpdate).toHaveBeenCalledOnce();
    expect(mocks.book.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: bookId }),
      { $inc: { availableCopies: 1 } }
    );
    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: studentId,
      performedBy: staffId,
      action: "book_returned",
    }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it("completes and audits the return if the borrower account was deleted", async () => {
    mocks.borrow.findById.mockReturnValue({
      populate: vi.fn().mockResolvedValue({
        _id: borrowId,
        status: "active",
        book: activeBook,
        borrower: studentId,
      }),
    });
    mocks.borrow.findOneAndUpdate.mockReturnValue({
      populate: vi.fn().mockResolvedValue({
        _id: borrowId,
        status: "returned",
        book: activeBook,
        borrower: studentId,
      }),
    });
    mocks.user.findById.mockReturnValue({
      select: vi.fn().mockResolvedValue(null),
    });
    const next = vi.fn();
    const res = makeResponse();

    await returnBook(
      { params: { id: borrowId }, user: { _id: staffId } },
      res,
      next
    );

    expect(next).not.toHaveBeenCalled();
    expect(mocks.registry.findOne).not.toHaveBeenCalled();
    expect(mocks.book.findOneAndUpdate).toHaveBeenCalledOnce();
    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: studentId,
      performedBy: staffId,
      action: "book_returned",
    }));
    expect(mocks.notifyBookReturned).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it("returns only active Registry-backed student matches from borrow search", async () => {
    const eligible = { ...activeStudent };
    const ineligible = {
      ...activeStudent,
      _id: "507f1f77bcf86cd799439014",
      universityId: "UNI-200",
    };
    const userQuery = {
      select: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([eligible, ineligible]),
    };
    mocks.user.find.mockReturnValue(userQuery);
    mocks.registry.find.mockReturnValue({
      select: vi.fn().mockResolvedValue([{
        claimedBy: studentId,
        universityId: "UNI-100",
      }]),
    });
    const res = makeResponse();
    const next = vi.fn();

    await searchStudents({ query: { q: "UNI" } }, res, next);

    expect(mocks.user.find).toHaveBeenCalledWith(expect.objectContaining({
      role: "student",
      status: "active",
      accountStatus: "active",
      isUniversityVerified: true,
    }));
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: [eligible],
    });
    expect(next).not.toHaveBeenCalled();
  });
});
