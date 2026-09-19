// backend/utils/sebCheck.js
//
// Enforces "Require Safe Exam Browser" for a given exam. Called at the top
// of every student-facing exam endpoint (validate-token, start, submit,
// autosave, log-cheating) — not just once at entry — so that closing SEB
// mid-exam and continuing from Chrome is rejected on every subsequent call,
// not only blocked by hiding a button in the UI.
//
// Two layers of defense:
//   1. User-Agent check — cheap, but trivially spoofable (curl -A "SEB").
//   2. Config Key Hash check — SEB (when the .seb config file we hand out
//      carries `examKeySalt`) sends a header:
//         X-SafeExamBrowser-ConfigKeyHash: sha256(fullRequestURL + configKey)
//      We recompute that hash server-side using the same configKey we
//      generated and stored on the exam. An attacker who doesn't know the
//      configKey (it's never sent to the browser in plaintext outside the
//      .seb file itself) cannot forge a matching hash. This is the layer
//      that actually makes the requirement enforceable, not just cosmetic.

import crypto from "crypto";
import { AppError } from "./AppError.js";

const SEB_HASH_HEADER = "x-safeexambrowser-configkeyhash";

/**
 * @param {import("../model/Exam.js").default} exam - must have been fetched
 *   with `.select("+sebConfigKey")` if you want layer 2 to run.
 * @param {import("express").Request} req
 */
export function assertSebIfRequired(exam, req) {
  if (!exam?.security?.sebRequired) return;
  if (process.env.DEBUG_SEB === "1") {
    try {
      console.log("sebCheck assertSebIfRequired called", {
        examId: exam?._id?.toString(),
        token: exam?.token,
        url: `${req.protocol}://${req.get("host")}${req.originalUrl}`,
        ua: req.headers["user-agent"],
        headers: Object.keys(req.headers).filter(k => /safeexam|user-agent|host|x-/i.test(k))
      });
    } catch (e) {
      /* ignore logging errors */
    }
  }

  const ua = req.headers["user-agent"] || "";
  const hash = req.headers[SEB_HASH_HEADER];

  const looksLikeSeb = /SEB/i.test(ua);

  if (!looksLikeSeb && !hash) {
    throw new AppError(
      "This exam must be opened using Safe Exam Browser.",
      428 // Precondition Required
    );
  }

  // If we have a configKey on file, require and verify the strong proof.
  // (If sebConfigKey wasn't generated for some legacy exam, we fall back to
  // the UA check only — but new exams always get one at creation time.)
  if (exam.sebConfigKey) {
    if (!hash) {
      throw new AppError(
        "Missing Safe Exam Browser verification header. Please open this exam using the provided .seb configuration file.",
        403
      );
    }

    const fullUrl = `${req.protocol}://${req.get("host")}${req.originalUrl}`;
    const expected = crypto
      .createHash("sha256")
      .update(fullUrl + exam.sebConfigKey)
      .digest("hex");

    // Some SEB versions hash the URL both with and without a trailing slash,
    // or send a comma-separated list of candidate hashes if browserExamKey
    // and configKey hashes are both enabled. Handle the comma-separated case
    // defensively so a valid client isn't rejected on a formatting quirk.
    const candidates = String(hash).split(",").map(h => h.trim());
    if (!candidates.includes(expected)) {
      throw new AppError(
        "Safe Exam Browser verification failed for this exam. Please redownload the .seb configuration file from your instructor.",
        403
      );
    }
  }
}

export { SEB_HASH_HEADER };