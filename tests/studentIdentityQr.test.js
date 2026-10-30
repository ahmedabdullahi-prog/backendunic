import { beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";

const mocks = vi.hoisted(() => ({
  user: { findById: vi.fn() },
  registry: { findOne: vi.fn() },
  auditLog: { create: vi.fn() },
}));

vi.mock("../model/User.js", () => ({ default: mocks.user }));
vi.mock("../model/Registry.js", () => ({ default: mocks.registry }));
vi.mock("../model/AuditLog.js", () => ({ default: mocks.auditLog }));

vi.stubEnv("JWT_SECRET", "test-student-identity-signing-secret");

const { issueStudentIdentityQr, verifyStudentIdentityQr } = await import(
  "../services/studentIdentityQrService.js"
);

const student = {
  _id: "507f1f77bcf86cd799439011",
  name: "Amina Hassan",
  fullName: "Amina Hassan",
  role: "student",
  status: "active",
  accountStatus: "active",
  isUniversityVerified: true,
  universityId: "UNI-100",
};
const registry = {
  _id: "507f1f77bcf86cd799439012",
  universityId: "UNI-100",
  fullName: "Amina Hassan",
  department: "Computing",
  semester: 4,
  role: "student",
  status: "active",
};

const setStudent = () => {
  mocks.user.findById.mockReturnValue({
    select: vi.fn().mockResolvedValue(student),
  });
  mocks.registry.findOne.mockReturnValue({
    select: vi.fn().mockResolvedValue(registry),
  });
};

describe("library student identity QR", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    setStudent();
  });

  it("issues a short-lived signed token without student PII and verifies the registry-backed record", async () => {
    const issued = await issueStudentIdentityQr(student._id);
    const claims = jwt.decode(issued.token);
    expect(issued.expiresAt).toBeInstanceOf(Date);
    expect(claims).toMatchObject({ sub: student._id, typ: "library_student_identity" });
    expect(claims).not.toHaveProperty("fullName");
    expect(claims).not.toHaveProperty("universityId");

    const result = await verifyStudentIdentityQr(issued.token, "staff-1");
    expect(result).toEqual({
      id: student._id,
      fullName: "Amina Hassan",
      universityId: "UNI-100",
      department: "Computing",
      role: "student",
      semester: 4,
      registrationStatus: "active",
    });
    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: student._id,
      action: "student_identity_qr_verified",
      performedBy: "staff-1",
      details: { result: "verified" },
    }));
  });

  it("rejects expired tokens and records the verifying staff actor", async () => {
    const issued = await issueStudentIdentityQr(student._id);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(issued.expiresAt.getTime() + 1));

    await expect(verifyStudentIdentityQr(issued.token, "staff-2"))
      .rejects.toMatchObject({ statusCode: 400, message: "Student QR token has expired" });
    expect(mocks.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      action: "student_identity_qr_verification_failed",
      performedBy: "staff-2",
      details: { result: "expired" },
    }));
  });

  it("refuses tokens for users without an active Registry-backed student record", async () => {
    const issued = await issueStudentIdentityQr(student._id);
    mocks.registry.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(null),
    });

    await expect(verifyStudentIdentityQr(issued.token, "staff-3"))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  it("does not accept the signed reservation QR format as a student identity token", async () => {
    await expect(verifyStudentIdentityQr("reservation-random.reservation-signature", "staff-4"))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.user.findById).not.toHaveBeenCalled();
  });
});
