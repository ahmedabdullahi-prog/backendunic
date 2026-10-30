import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { findById: vi.fn(), findByIdAndUpdate: vi.fn() },
  auditLog: { find: vi.fn(), create: vi.fn(), insertMany: vi.fn() },
  reservation: { countDocuments: vi.fn() },
  registry: { findOne: vi.fn() },
  student: { findOne: vi.fn() },
  teacher: { findOne: vi.fn() },
  role: { findOne: vi.fn() },
}));

vi.mock("../model/User.js", () => ({ default: mocks.user }));
vi.mock("../model/AuditLog.js", () => ({ default: mocks.auditLog }));
vi.mock("../model/Role.js", () => ({ default: mocks.role }));
vi.mock("../model/userrole.js", () => ({ default: mocks.role }));
vi.mock("../model/Seat.js", () => ({ default: {} }));
vi.mock("../model/Book.js", () => ({ default: {} }));
vi.mock("../model/Reservation.js", () => ({ default: { countDocuments: mocks.reservation.countDocuments } }));
vi.mock("../model/Borrow.js", () => ({ default: {} }));
vi.mock("../model/Registry.js", () => ({ default: { findOne: mocks.registry.findOne } }));
vi.mock("../model/UniversityStudent.js", () => ({ default: { findOne: mocks.student.findOne } }));
vi.mock("../model/Teacher.js", () => ({ default: { findOne: mocks.teacher.findOne } }));
vi.mock("../model/ReservationLog.js", () => ({ default: {} }));
vi.mock("../model/Exam.js", () => ({ default: {} }));
vi.mock("../model/Meeting.js", () => ({ default: {} }));
vi.mock("../services/OnlineUser.js", () => ({ getOnlineUsersCount: vi.fn() }));
vi.mock("../services/reservation.service.js", () => ({ verifyQrTokenSignature: vi.fn() }));
vi.mock("../services/analyticsService.js", () => ({
  getReservationTrend: vi.fn(),
  getReservationStatusBreakdown: vi.fn(),
  getTopReservedBooks: vi.fn(),
  getPeakHoursData: vi.fn(),
  getZoneData: vi.fn(),
  getPendingSeatApprovals: vi.fn(),
  getExtendedDashboardStats: vi.fn(),
}));
vi.mock("../utils/cloudinaryFiles.js", () => ({
  uploadCoverImage: vi.fn(),
  uploadEbookFile: vi.fn(),
  deleteCloudinaryResource: vi.fn(),
}));

const {
  getUserById,
  updateUser,
  updateUserRole,
  updateUserPermissionOverrides,
  updateUserStatus,
  updateUserUniversityVerification,
  setUserLibrarianStatus,
} = await import("../services/adminService.js");

const query = (value) => {
  const chain = {
    select: vi.fn(() => chain),
    sort: vi.fn(() => chain),
    skip: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    populate: vi.fn(() => chain),
    lean: vi.fn(async () => value),
  };
  return chain;
};

const userId = "507f1f77bcf86cd799439011";

describe("admin user details", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.reservation.countDocuments.mockResolvedValue(0);
    mocks.auditLog.find.mockReturnValue(query([]));
  });

  it("loads a student's registry and academic profile through the real profile relationship", async () => {
    mocks.user.findById.mockReturnValue(query({
      _id: userId,
      name: "Amina Hassan",
      email: "amina@example.test",
      role: "student",
      universityId: "UNI-100",
      isUniversityVerified: true,
    }));
    mocks.registry.findOne.mockReturnValue(query({
      _id: "registry-1",
      fullName: "Amina Hassan",
      universityId: "UNI-100",
      role: "student",
      department: "Computing",
      semester: 4,
      gender: "female",
      status: "active",
    }));
    mocks.student.findOne.mockReturnValue(query({
      classes: [{
        classCode: "CS-401-A",
        section: "A",
        academicYear: "2025-2026",
        semester: 4,
        courseId: { courseCode: "CS401", title: "Databases", department: "Computing" },
      }],
      enrolledCourses: [{ courseCode: "CS401", title: "Databases", department: "Computing", semester: 4 }],
    }));
    mocks.auditLog.find.mockReturnValue(query([{
      _id: "audit-1",
      action: "user_updated",
      details: {
        after: { password: "must-not-be-returned" },
        changes: [
          { field: "fullName", from: "Amina", to: "Amina Hassan" },
          { field: "password", from: "old", to: "new" },
        ],
      },
      performedBy: { _id: "admin-1", name: "Admin User" },
      createdAt: new Date("2026-05-10T10:00:00.000Z"),
    }]));

    const result = await getUserById(userId);

    expect(result.registry).toMatchObject({
      universityId: "UNI-100",
      department: "Computing",
      semester: 4,
      gender: "female",
      status: "active",
      classes: [{ classCode: "CS-401-A", academicYear: "2025-2026" }],
      courses: [{ courseCode: "CS401", title: "Databases" }],
    });
    expect(mocks.student.findOne).toHaveBeenCalledWith({ registryId: "registry-1" });
    expect(result.auditLogs[0]).toMatchObject({
      id: "audit-1",
      action: "user_updated",
      details: { changes: [{ field: "fullName", from: "Amina", to: "Amina Hassan" }] },
      performedBy: { id: "admin-1", name: "Admin User" },
    });
    expect(result.auditLogs[0].details).not.toHaveProperty("after");
    expect(mocks.auditLog.find.mock.results[0].value.sort).toHaveBeenCalledWith({ createdAt: -1 });
  });

  it("keeps missing academic data honest and does not query a student profile without a registry link", async () => {
    mocks.user.findById.mockReturnValue(query({
      _id: userId,
      name: "Unlinked Student",
      email: "student@example.test",
      role: "student",
      isUniversityVerified: false,
    }));
    mocks.registry.findOne.mockReturnValue(query(null));

    const result = await getUserById(userId);

    expect(result.registry).toBeNull();
    expect(mocks.student.findOne).not.toHaveBeenCalled();
  });

  it("returns teacher-specific details and does not treat teachers as students", async () => {
    mocks.user.findById.mockReturnValue(query({
      _id: userId,
      name: "Teacher One",
      role: "teacher",
      universityId: "T-100",
      isUniversityVerified: true,
    }));
    mocks.registry.findOne.mockReturnValue(query({
      _id: "registry-teacher",
      universityId: "T-100",
      role: "teacher",
      department: "Computing",
      status: "active",
    }));
    mocks.teacher.findOne.mockReturnValue(query({
      specialization: "Networks",
      office: "B12",
      employmentType: "full_time",
      hireDate: new Date("2024-09-01T00:00:00.000Z"),
      courses: [{ courseCode: "CS401", title: "Databases", department: "Computing" }],
      classes: [],
    }));

    const result = await getUserById(userId);

    expect(result.registry).toMatchObject({
      role: "teacher",
      specialization: "Networks",
      office: "B12",
      employmentType: "full_time",
      courses: [{ courseCode: "CS401", title: "Databases" }],
    });
    expect(mocks.teacher.findOne).toHaveBeenCalledWith({ registryId: "registry-teacher" });
    expect(mocks.student.findOne).not.toHaveBeenCalled();
  });

  it("records account status changes with the administrator and safe before/after values", async () => {
    mocks.user.findById.mockReturnValue(query({ status: "active", accountStatus: "active" }));
    mocks.user.findByIdAndUpdate.mockResolvedValue({
      _id: userId,
      status: "suspended",
      accountStatus: "suspended",
    });

    await updateUserStatus(userId, "suspended", "admin-1", "reason not included in audit");

    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      userId,
      action: "account_suspended",
      performedBy: "admin-1",
      details: {
        changes: [{ field: "accountStatus", from: "active", to: "suspended" }],
      },
    }));
    expect(JSON.stringify(mocks.auditLog.create.mock.calls[0])).not.toContain("reason not included");
  });

  it("records profile and role changes without logging unrelated private fields", async () => {
    mocks.user.findById.mockReturnValue(query({
      name: "Old Name",
      email: "user@example.test",
      role: "student",
      status: "active",
      accountStatus: "active",
      emailVerified: true,
      isUniversityVerified: false,
    }));
    mocks.user.findByIdAndUpdate.mockResolvedValue({
      _id: userId,
      name: "New Name",
      email: "user@example.test",
      role: "student",
      status: "active",
      accountStatus: "active",
      emailVerified: true,
      isUniversityVerified: false,
    });

    await updateUser(userId, { name: "New Name" }, "admin-1");

    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      action: "user_updated",
      performedBy: "admin-1",
      details: { changes: [{ field: "fullName", from: "Old Name", to: "New Name" }] },
    }));

    vi.clearAllMocks();
    mocks.role.findOne.mockResolvedValue({ name: "teacher" });
    mocks.user.findById.mockReturnValue(query({ role: "student" }));
    mocks.user.findByIdAndUpdate.mockResolvedValue({ _id: userId, role: "teacher" });

    await updateUserRole(userId, "teacher", "admin-1");

    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      action: "role_changed",
      performedBy: "admin-1",
      details: { changes: [{ field: "role", from: "student", to: "teacher" }] },
    }));
  });

  it("records university verification transitions", async () => {
    mocks.user.findById.mockReturnValue(query({ isUniversityVerified: true }));
    mocks.user.findByIdAndUpdate.mockResolvedValue({
      _id: userId,
      isUniversityVerified: false,
    });

    await updateUserUniversityVerification(userId, false, "admin-1");

    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      action: "university_unverified",
      performedBy: "admin-1",
      details: {
        changes: [{ field: "universityVerified", from: true, to: false }],
      },
    }));
  });

  it("returns explicit permission overrides from the user detail endpoint", async () => {
    const user = {
      _id: userId,
      name: "Library Staff",
      email: "librarian@example.test",
      role: "librarian",
      status: "active",
      accountStatus: "active",
      permissionOverrides: new Map([
        ["book.borrow", true],
        ["lab.access", false],
      ]),
    };
    mocks.user.findById.mockReturnValue(query(user));
    mocks.registry.findOne.mockReturnValue(query(null));
    mocks.auditLog.find.mockReturnValue(query([]));
    mocks.reservation.countDocuments.mockResolvedValue(0);

    const result = await getUserById(userId);

    expect(result.user.permissionOverrides).toEqual({
      "book.borrow": true,
      "lab.access": false,
    });
    expect(mocks.user.findById.mock.results[0].value.select)
      .toHaveBeenCalledWith(expect.stringContaining("permissionOverrides"));
  });

  it("requires independent librarian creation instead of converting a teacher account", async () => {
    const user = {
      _id: userId,
      role: "teacher",
      librarianPreviousRole: null,
      status: "active",
      accountStatus: "active",
      save: vi.fn().mockResolvedValue(undefined),
    };
    mocks.user.findById.mockReturnValue({
      select: vi.fn().mockResolvedValue(user),
    });
    await expect(setUserLibrarianStatus(userId, true, "admin-1"))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(user.role).toBe("teacher");
    expect(user.save).not.toHaveBeenCalled();
    expect(mocks.auditLog.create).not.toHaveBeenCalled();
  });

  it("does not grant librarian access to an existing admin", async () => {
    const user = { _id: userId, role: "admin", save: vi.fn() };
    mocks.user.findById.mockReturnValue({
      select: vi.fn().mockResolvedValue(user),
    });

    await expect(setUserLibrarianStatus(userId, true, "admin-1"))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(user.save).not.toHaveBeenCalled();
    expect(mocks.auditLog.create).not.toHaveBeenCalled();
  });

  it("persists permission overrides and audits the administrator who changed them", async () => {
    const user = {
      _id: userId,
      permissionOverrides: new Map([["book.borrow", false]]),
      save: vi.fn().mockResolvedValue(undefined),
    };
    mocks.user.findById.mockResolvedValue(user);

    await updateUserPermissionOverrides(
      userId,
      { "book.borrow": true, "lab.access": false },
      "admin-1"
    );

    expect(user.permissionOverrides).toEqual(new Map([
      ["book.borrow", true],
      ["lab.access", false],
    ]));
    expect(mocks.auditLog.create).toHaveBeenCalledWith({
      userId,
      action: "user_permission_overrides_updated",
      details: {
        changes: [
          { permission: "book.borrow", from: false, to: true },
          { permission: "lab.access", from: null, to: false },
        ],
      },
      performedBy: "admin-1",
    });
  });
});
