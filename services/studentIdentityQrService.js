import crypto from "crypto";
import jwt from "jsonwebtoken";
import User from "../model/User.js";
import Registry from "../model/Registry.js";
import AuditLog from "../model/AuditLog.js";
import { AppError } from "../utils/AppError.js";

const TOKEN_LIFETIME_SECONDS = 180;

const getSigningKey = () => {
  const secret = (
    process.env.STUDENT_QR_SIGNING_SECRET ||
    process.env.JWT_SECRET ||
    ""
  ).trim();
  if (!secret) {
    throw new AppError("Student QR signing is not configured", 503);
  }

  return crypto
    .createHmac("sha256", secret)
    .update("unicore:library-student-identity:v1")
    .digest();
};

const loadVerifiedStudent = async (userId) => {
  const user = await User.findById(userId).select(
    "_id name fullName role status accountStatus isUniversityVerified universityId"
  );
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
  }).select("_id universityId fullName department semester role status");

  const universityId = String(user.universityId || "").trim().toUpperCase();
  if (
    !registry ||
    (universityId &&
      universityId !== String(registry.universityId || "").trim().toUpperCase())
  ) {
    return null;
  }

  return {
    user,
    registry,
    student: {
      id: String(user._id),
      fullName: registry.fullName || user.fullName || user.name,
      universityId: registry.universityId,
      department: registry.department,
      role: registry.role,
      semester: registry.semester ?? null,
      registrationStatus: registry.status,
    },
  };
};

const auditVerification = async ({ userId = null, performedBy, action, result }) => {
  try {
    await AuditLog.create({
      userId,
      action,
      details: { result },
      performedBy,
    });
  } catch (error) {
    console.error("[StudentIdentityQr] audit log failed:", error.message);
  }
};

export const issueStudentIdentityQr = async (userId) => {
  const matched = await loadVerifiedStudent(userId);
  if (!matched) {
    throw new AppError(
      "A verified, active Registry-backed student account is required",
      403
    );
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = new Date((issuedAt + TOKEN_LIFETIME_SECONDS) * 1000);
  const token = jwt.sign(
    { typ: "library_student_identity", jti: crypto.randomUUID(), iat: issuedAt },
    getSigningKey(),
    {
      algorithm: "HS256",
      subject: String(matched.user._id),
      expiresIn: TOKEN_LIFETIME_SECONDS,
    }
  );

  return { token, expiresAt };
};

export const verifyStudentIdentityQr = async (token, performedBy) => {
  let userId = null;
  try {
    if (typeof token !== "string" || !token.trim()) {
      throw new AppError("Student QR token is required", 400);
    }

    const payload = jwt.verify(token, getSigningKey(), {
      algorithms: ["HS256"],
    });
    if (
      payload.typ !== "library_student_identity" ||
      typeof payload.sub !== "string" ||
      !/^[a-f\d]{24}$/i.test(payload.sub)
    ) {
      throw new AppError("Invalid student QR token", 400);
    }

    userId = payload.sub;
    const matched = await loadVerifiedStudent(userId);
    if (!matched) {
      throw new AppError(
        "QR does not match an active, verified Registry-backed student",
        403
      );
    }

    await auditVerification({
      userId: matched.user._id,
      performedBy,
      action: "student_identity_qr_verified",
      result: "verified",
    });
    return matched.student;
  } catch (error) {
    await auditVerification({
      userId,
      performedBy,
      action: "student_identity_qr_verification_failed",
      result: error.name === "TokenExpiredError" ? "expired" : "rejected",
    });
    if (error instanceof AppError) throw error;
    if (error.name === "TokenExpiredError") {
      throw new AppError("Student QR token has expired", 400);
    }
    if (error.name === "JsonWebTokenError" || error.name === "NotBeforeError") {
      throw new AppError("Invalid student QR token", 400);
    }
    throw error;
  }
};
