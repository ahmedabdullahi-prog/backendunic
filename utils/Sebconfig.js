// backend/utils/sebConfig.js
//
// Builds the .seb (plist) configuration content for a given exam. Shared by:
//   • teacher-facing downloadSebConfig  (Examcontroller.js) — manual download
//   • public student-facing getStudentSebLaunchConfig — used by the seb://
//     deep link so SEB fetches this directly when the student clicks
//     "Start Secure Exam" (see sebCheck.js comments for why this route has
//     no student auth requirement).
//
// Quit password default: "uniso" (SHA-256 hex). Teachers can override via
// exam.security.sebQuitPassword if ever needed — hash is computed here.

import crypto from "crypto";

const escapeXml = (str) =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** SEB expects SHA-256(password) as lowercase hex for hashedQuitPassword. */
export function hashSebQuitPassword(plain = "uniso") {
  return crypto.createHash("sha256").update(String(plain), "utf8").digest("hex");
}

/**
 * @param {import("../model/Exam.js").default} exam - must include sebConfigKey
 *   (fetch with `.select("+sebConfigKey")`).
 * @param {string} startUrl - the URL SEB should open once it launches.
 * @returns {string} plist XML content
 */
export function buildSebPlist(exam, startUrl) {
  const quitPassword = exam?.security?.sebQuitPassword || process.env.SEB_QUIT_PASSWORD || "uniso";
  const hashedQuit = hashSebQuitPassword(quitPassword);
  const salt = exam?.sebConfigKey || "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>startURL</key><string>${escapeXml(startUrl)}</string>
  <key>sebConfigPurpose</key><integer>0</integer>
  <key>originatorVersion</key><string>SEB 3.10</string>
  <key>sendBrowserExamKey</key><true/>
  <key>sendConfigKey</key><true/>
  <key>allowQuit</key><true/>
  <key>hashedQuitPassword</key><string>${hashedQuit}</string>
  <key>quitURLConfirm</key><true/>
  <key>browserWindowAllowReload</key><false/>
  <key>enableRightMouseClick</key><false/>
  <key>allowSpellCheck</key><false/>
  <key>showTaskBar</key><false/>
  <key>allowSwitchToApplications</key><false/>
  <key>enableEsc</key><false/>
  <key>enableCtrlEsc</key><false/>
  <key>enableAltEsc</key><false/>
  <key>enableAltTab</key><false/>
  <key>enableAltF4</key><false/>
  <key>enableF1</key><false/>
  <key>enablePrintScreen</key><false/>
  <key>URLFilterEnable</key><true/>
  <key>examKeySalt</key><string>${escapeXml(salt)}</string>
</dict>
</plist>`;
}

/**
 * Converts a normal http(s) config URL into SEB's deep-link scheme.
 * SEB registers "seb" and "sebs" as protocol handlers — opening
 * sebs://host/path makes SEB itself fetch https://host/path (this endpoint)
 * and launch using that config, with no file download or manual "open with"
 * step needed from the student.
 *
 *   https://example.com/x  ->  sebs://example.com/x
 *   http://example.com/x   ->  seb://example.com/x
 */
export function toSebDeepLink(httpUrl) {
  if (httpUrl.startsWith("https://")) return "sebs://" + httpUrl.slice("https://".length);
  if (httpUrl.startsWith("http://")) return "seb://" + httpUrl.slice("http://".length);
  return httpUrl;
}