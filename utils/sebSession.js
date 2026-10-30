import crypto from "node:crypto";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import { getAuthCookieOptions } from "./cookies.js";

export const SEB_SESSION_COOKIE = "sebExamSession";
export const SEB_SESSION_COOKIE_PATH = "/api";

export const hashSebCredential = (value) =>
  crypto.createHash("sha256").update(value, "utf8").digest("hex");

export function setSebSessionCookie(res, credential, expiresAt, req) {
  res.cookie(SEB_SESSION_COOKIE, credential, {
    ...getAuthCookieOptions({ path: SEB_SESSION_COOKIE_PATH }, req),
    maxAge: Math.max(0, new Date(expiresAt).getTime() - Date.now()),
  });
}

export function clearSebSessionCookie(res, req) {
  res.clearCookie(
    SEB_SESSION_COOKIE,
    getAuthCookieOptions({ path: SEB_SESSION_COOKIE_PATH }, req),
  );
}

export async function invalidateSebSession({ examId, studentId, submissionId }) {
  await ExamLaunchToken.updateMany(
    { purpose: "seb", examId, studentId, submissionId },
    {
      $set: {
        sebSessionTokenHash: null,
        launchExpiresAt: new Date(),
        expiresAt: new Date(),
      },
    },
  );
}
