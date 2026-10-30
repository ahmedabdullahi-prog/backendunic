import crypto from "node:crypto";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import Submission from "../model/Submission.js";
import { AppError } from "./AppError.js";
import { resolveAllowedOrigins } from "./corsConfig.js";

const SEB_HASH_HEADER = "x-safeexambrowser-configkeyhash";
const SEB_LAUNCH_HEADER = "x-unicore-seb-launch-token";
const TOKEN_AUDIENCE = "unicores-web";
const TOKEN_ACTION = "redeem-and-start";

const sha256 = (value) =>
  crypto.createHash("sha256").update(value, "utf8").digest("hex");

function matchesHash(receivedHash, expectedHash) {
  const receivedValue = String(receivedHash || "").trim().toLowerCase();
  if (!/^[a-f\d]{64}$/.test(receivedValue)) return false;
  const received = Buffer.from(receivedValue, "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return received.length === expected.length &&
    crypto.timingSafeEqual(received, expected);
}

function getRequestUrl(req) {
  const forwardedHost = String(req.get("x-forwarded-host") || "")
    .split(",", 1)[0]
    .trim();
  const forwardedProtocol = String(req.get("x-forwarded-proto") || "")
    .split(",", 1)[0]
    .trim()
    .toLowerCase();

  if (forwardedHost && ["http", "https"].includes(forwardedProtocol)) {
    const forwardedOrigin = `${forwardedProtocol}://${forwardedHost}`;
    if (resolveAllowedOrigins().includes(forwardedOrigin)) {
      return `${forwardedOrigin}${req.originalUrl}`.split("#", 1)[0];
    }
  }

  return `${req.protocol}://${req.get("host")}${req.originalUrl}`.split("#", 1)[0];
}

/**
 * Validate SEB's documented Config Key hash and bind it to the authenticated
 * student, exam, and (once started) the student's active submission.
 */
export async function assertSebIfRequired(exam, req, { allowUnbound = false } = {}) {
  if (!exam?.security?.sebRequired) return null;

  const userId = req.user?._id;
  if (!userId || req.user?.role !== "student") {
    throw new AppError("An authenticated student session is required for this SEB exam.", 403);
  }

  const launchToken = req.headers?.[SEB_LAUNCH_HEADER];
  if (typeof launchToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(launchToken)) {
    throw new AppError(
      "Open this exam using the student-specific Safe Exam Browser configuration.",
      428,
    );
  }

  const launchRecord = await ExamLaunchToken.findOne({
    token: sha256(launchToken),
    purpose: "seb",
    audience: TOKEN_AUDIENCE,
    action: TOKEN_ACTION,
    examId: exam._id,
    studentId: userId,
    usedAt: { $ne: null },
    expiresAt: { $gt: new Date() },
  }).select("+sebConfigKey");

  if (!launchRecord?.sebConfigKey) {
    throw new AppError("The Safe Exam Browser launch is invalid or expired.", 403);
  }

  const submission = await Submission.findOne({
    examId: exam._id,
    studentId: userId,
  }).select("+sebLaunchTokenId +sebConfigKey");

  const launchBoundToDifferentAttempt =
    (launchRecord.submissionId && !submission) ||
    (submission &&
      launchRecord.submissionId &&
      String(launchRecord.submissionId) !== String(submission._id));
  const submissionBoundToDifferentLaunch = submission &&
    String(submission.sebLaunchTokenId || "") !== String(launchRecord._id);
  const submissionHasDifferentConfig = submission &&
    String(submission.sebConfigKey || "") !== String(launchRecord.sebConfigKey);
  const launchNotBoundToSubmission = submission &&
    String(launchRecord.submissionId || "") !== String(submission._id);

  if (
    launchBoundToDifferentAttempt ||
    (submission &&
      !allowUnbound &&
      (
        submissionBoundToDifferentLaunch ||
        submissionHasDifferentConfig ||
        launchNotBoundToSubmission
      ))
  ) {
    throw new AppError("This Safe Exam Browser session is not bound to the active exam attempt.", 403);
  }

  const headerHash = req.headers?.[SEB_HASH_HEADER];
  if (typeof headerHash !== "string" || !launchRecord.sebConfigKey) {
    throw new AppError("Safe Exam Browser did not provide a valid configuration key.", 403);
  }

  const requestUrl = getRequestUrl(req);
  const expectedHash = sha256(`${requestUrl}${launchRecord.sebConfigKey}`);
  if (!matchesHash(headerHash, expectedHash)) {
    throw new AppError(
      "Safe Exam Browser verification failed. Download a new configuration from the exam page.",
      403,
    );
  }

  return launchRecord;
}

export { SEB_HASH_HEADER, SEB_LAUNCH_HEADER };
