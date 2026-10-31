import crypto from "node:crypto";
import Submission from "../model/Submission.js";
import { AppError } from "./AppError.js";
const SEB_HASH_HEADER = "x-safeexambrowser-configkeyhash";
export const SEB_DIAGNOSTIC_BUILD_ID = "seb-verification-diagnostics-2026-10-30.1";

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

function getForwardedValue(req, headerName) {
  const value = req.headers?.[headerName];
  return typeof value === "string" ? value.split(",")[0].trim() : "";
}

function getObservedRequest(req) {
  const host = getForwardedValue(req, "x-forwarded-host") ||
    String(req.get?.("host") || req.headers?.host || "");
  const protocol = getForwardedValue(req, "x-forwarded-proto") ||
    String(req.protocol || "http");
  const path = typeof req.originalUrl === "string" ? req.originalUrl : "";
  let url = null;
  try {
    if (host) url = new URL(path, `${protocol.replace(/:$/, "")}://${host}`);
  } catch {
    url = null;
  }

  if (!url) {
    return {
      host: host || null,
      origin: null,
      path: path || null,
      url: null,
    };
  }

  const hashUrl = url.href;
  for (const [key, value] of url.searchParams.entries()) {
    if (/token|password|secret|auth|cookie|credential|key/i.test(key) ||
      /^[A-Za-z0-9_-]{32,}$/.test(value)) {
      url.searchParams.set(key, "[redacted]");
    }
  }
  url.pathname = url.pathname.replace(
    /\/[A-Za-z0-9_-]{32,}(?=\/|$)/g,
    "/[redacted]",
  );
  url.hash = "";

  return {
    host: host || null,
    origin: url.origin,
    path: `${url.pathname}${url.search}`,
    url: url.href,
    hashUrl,
  };
}

function getHashFingerprint(value) {
  if (typeof value !== "string") return null;
  return crypto.createHash("sha256").update(value, "utf8").digest("hex").slice(0, 10);
}

function getHeaderNames(req) {
  return Object.keys(req.headers || {}).filter((name) =>
    /safeexambrowser|browserexam|configkey|x-forwarded-(host|proto)/i.test(name),
  ).sort();
}

function getLaunchTokenStatus(launchRecord) {
  if (!launchRecord) return "missing";
  if (launchRecord.usedAt) return "consumed";
  if (launchRecord.launchExpiresAt &&
    new Date(launchRecord.launchExpiresAt) <= new Date()) {
    return "expired";
  }
  return "valid";
}

export function logSebDiagnostic({
  stage,
  reason,
  launchRecord,
  req,
  ...details
}) {
  const observed = getObservedRequest(req);
  const configuredOrigin = (() => {
    try {
      return launchRecord?.sebStartUrl
        ? new URL(launchRecord.sebStartUrl).origin
        : null;
    } catch {
      return null;
    }
  })();
  const proxyHeadersPresent = Boolean(
    req.headers?.["x-forwarded-host"] || req.headers?.["x-forwarded-proto"],
  );
  const names = getHeaderNames(req);
  const receivedHash = req.headers?.[SEB_HASH_HEADER];
  if (process.env.NODE_ENV !== "production") {
    req.res?.setHeader?.("X-UniCORE-SEB-Diagnostic-Build", SEB_DIAGNOSTIC_BUILD_ID);
  }

  const logger = details.result === "accepted" ? console.info : console.warn;
  logger("[SEB verification]", {
    buildId: SEB_DIAGNOSTIC_BUILD_ID,
    environment: process.env.NODE_ENV === "production" ||
      process.env.RENDER === "true" ||
      process.env.VERCEL === "1" ||
      Boolean(process.env.WEBSITE_SITE_NAME || process.env.WEBSITE_INSTANCE_ID)
      ? "production"
      : "development",
    backendVersion: process.env.BUILD_VERSION || process.env.npm_package_version || "1.1",
    stage,
    reason,
    method: req.method || null,
    actualRequestUrl: observed.url,
    publicOrigin: observed.origin,
    publicHost: observed.host,
    requestPath: observed.path,
    configuredOrigin,
    proxyHeadersPresent,
    proxyHeaderStatus:
      configuredOrigin && observed.origin !== configuredOrigin && !proxyHeadersPresent
        ? "missing"
        : proxyHeadersPresent
          ? "present"
          : "not-required",
    diagnosticFlags:
      configuredOrigin && observed.origin !== configuredOrigin && !proxyHeadersPresent
        ? ["PROXY_HEADER_MISSING"]
        : [],
    sebConfigKeyHeaderPresent: typeof receivedHash === "string",
    sebHeaderNamesReceived: names,
    launchTokenStatus: getLaunchTokenStatus(launchRecord),
    tokenAlreadyConsumed: Boolean(launchRecord?.usedAt),
    examId: String(launchRecord?.examId || req.params?.examId || ""),
    studentId: String(launchRecord?.studentId || req.user?._id || ""),
    attemptId: String(
      launchRecord?.submissionId ||
      req.sebExamSubmission?._id ||
      details.attemptId ||
      "",
    ),
    ...details,
  });
}

function getRequestUrl(launchRecord, req) {
  let configuredOrigin;
  try {
    configuredOrigin = new URL(launchRecord.sebStartUrl).origin;
  } catch {
    return null;
  }

  const requestPath = req.originalUrl;
  if (
    typeof requestPath !== "string" ||
    !requestPath.startsWith("/") ||
    requestPath.startsWith("//")
  ) {
    return null;
  }

  try {
    const requestUrl = new URL(requestPath, `${configuredOrigin}/`);
    if (requestUrl.origin !== configuredOrigin) return null;
    requestUrl.hash = "";
    return requestUrl.href;
  } catch {
    return null;
  }
}

export function assertSebConfigKey(launchRecord, req) {
  const headerHash = req.headers?.[SEB_HASH_HEADER];
  if (!launchRecord?.sebConfigKey) {
    logSebDiagnostic({
      stage: "config-key",
      reason: "INVALID_CONFIG_KEY",
      launchRecord,
      req,
      expectedConfigKeyCalculated: false,
      expectedHeaderName: SEB_HASH_HEADER,
      receivedHashFingerprint: getHashFingerprint(headerHash),
    });
    throw new AppError("Safe Exam Browser did not provide a valid configuration key.", 403);
  }

  if (typeof headerHash !== "string") {
    logSebDiagnostic({
      stage: "config-key",
      reason: "MISSING_SEB_HEADER",
      launchRecord,
      req,
      expectedConfigKeyCalculated: true,
      expectedHeaderName: SEB_HASH_HEADER,
      receivedHashFingerprint: null,
    });
    throw new AppError("Safe Exam Browser did not provide a valid configuration key.", 403);
  }

  const requestUrl = getRequestUrl(launchRecord, req);
  if (!requestUrl) {
    logSebDiagnostic({
      stage: "config-key",
      reason: "REQUEST_URL_MISMATCH",
      launchRecord,
      req,
      expectedConfigKeyCalculated: false,
      expectedHeaderName: SEB_HASH_HEADER,
      receivedHashFingerprint: getHashFingerprint(headerHash),
    });
    throw new AppError("Safe Exam Browser verification failed. Request a fresh launch from the exam page.", 403);
  }

  const expectedHash = sha256(`${requestUrl}${launchRecord.sebConfigKey}`);
  if (!matchesHash(headerHash, expectedHash)) {
    const observed = getObservedRequest(req);
    const observedHash = observed.hashUrl
      ? sha256(`${observed.hashUrl}${launchRecord.sebConfigKey}`)
      : null;
    const canonicalHashMatches = matchesHash(headerHash, expectedHash);
    const observedUrlHashMatches = observedHash
      ? matchesHash(headerHash, observedHash)
      : false;
    const configuredOrigin = new URL(launchRecord.sebStartUrl).origin;
    logSebDiagnostic({
      stage: "config-key",
      reason: observedUrlHashMatches
        ? "REQUEST_URL_MISMATCH"
        : "INVALID_CONFIG_KEY",
      launchRecord,
      req,
      expectedConfigKeyCalculated: true,
      expectedHeaderName: SEB_HASH_HEADER,
      receivedHashFingerprint: getHashFingerprint(headerHash),
      expectedHashFingerprint: getHashFingerprint(expectedHash),
      receivedHashMatchesExpected: canonicalHashMatches,
      receivedHashMatchesObservedUrl: observedUrlHashMatches,
      expectedRequestOrigin: new URL(requestUrl).origin,
      expectedRequestPath: new URL(requestUrl).pathname,
      observedRequestOriginDiffersFromLaunch:
        Boolean(observed.origin && observed.origin !== configuredOrigin),
    });
    throw new AppError(
      "Safe Exam Browser verification failed. Request a fresh launch from the exam page.",
      403,
    );
  }

  logSebDiagnostic({
    stage: "config-key",
    reason: "CONFIG_KEY_VALID",
    launchRecord,
    req,
    result: "accepted",
    expectedConfigKeyCalculated: true,
    expectedHeaderName: SEB_HASH_HEADER,
    receivedHashFingerprint: getHashFingerprint(headerHash),
    expectedHashFingerprint: getHashFingerprint(expectedHash),
    receivedHashMatchesExpected: true,
    expectedRequestOrigin: new URL(requestUrl).origin,
    expectedRequestPath: new URL(requestUrl).pathname,
  });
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

  const launchRecord = req.sebExamLaunch;
  if (!launchRecord) {
    logSebDiagnostic({
      stage: "session-binding",
      reason: "ATTEMPT_SESSION_MISMATCH",
      req,
      expectedConfigKeyCalculated: false,
      attemptBindingResult: "missing-launch-session",
      examId: String(exam._id),
      studentId: String(userId),
      attemptId: String(req.sebExamSubmission?._id || ""),
    });
    throw new AppError(
      "Open this exam using its student-specific Safe Exam Browser link.",
      428,
    );
  }

  if (
    String(launchRecord.examId) !== String(exam._id) ||
    String(launchRecord.studentId) !== String(userId)
  ) {
    logSebDiagnostic({
      stage: "session-binding",
      reason: "ATTEMPT_SESSION_MISMATCH",
      launchRecord,
      req,
      expectedConfigKeyCalculated: false,
      attemptBindingResult: "student-or-exam-mismatch",
    });
    throw new AppError("This Safe Exam Browser session is not authorized for this exam.", 403);
  }

  const submission = await Submission.findOne({
    ...(launchRecord.submissionId
      ? { _id: launchRecord.submissionId }
      : {}),
    examId: exam._id,
    studentId: userId,
    status: "in-progress",
    sessionEndsAt: { $gt: new Date() },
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
    logSebDiagnostic({
      stage: "session-binding",
      reason: launchRecord.connectedAt
        ? "ATTEMPT_ALREADY_CONNECTED"
        : "ATTEMPT_SESSION_MISMATCH",
      launchRecord,
      req,
      expectedConfigKeyCalculated: false,
      attemptBindingResult: "attempt-binding-mismatch",
      activeAttemptFound: Boolean(submission),
      attemptBoundToAnotherSession: true,
      attemptConnectedAt: Boolean(launchRecord.connectedAt),
    });
    throw new AppError("This Safe Exam Browser session is not bound to the active exam attempt.", 403);
  }

  assertSebConfigKey(launchRecord, req);

  return launchRecord;
}

export { SEB_HASH_HEADER };
