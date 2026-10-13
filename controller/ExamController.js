import mongoose from "mongoose";
// NOTE: assumes the Exam model from Exam.js (availableFrom/availableUntil/
// timeLimit, expanded `security`, and the full status lifecycle enum) and
// examLifecycle.service.js / examStatusScheduler.js in ../services/.
import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";
import { autoGradeSubmission } from "../services/grading.service.js";
import { syncExamStatuses, syncSingleExamStatus, recheckGradingCompletion } from "../services/Examlifecycle.service.js";
import Class from "../model/class.js";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import {
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
} from "../services/examEligibility.service.js";
import { finalizeExpiredSubmission } from "../services/examDeadline.service.js";
import { getStudentExamSessionStatus } from "../services/examSessionStatus.service.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";
import { assertSebIfRequired } from "../utils/sebCheck.js";
import { buildSebPlist } from "../utils/Sebconfig.js";
import crypto from "crypto";

const getFrontendUrl = (req) => {
  if (process.env.FRONTEND_URL) return process.env.FRONTEND_URL.replace(/\/+$/, "");
  const host = (req.get("host") || "").split(":")[0];
  if (process.env.NODE_ENV !== "production" && /^(localhost|127\.0\.0\.1)$/i.test(host)) {
    return "http://localhost:5173";
  }
  return process.env.NODE_ENV === "production" ? "https://www.unicores.tech" : `${req.protocol}://${req.get("host")}`;
};

const getBackendUrl = (req) => {
  if (process.env.BACKEND_URL) return process.env.BACKEND_URL.replace(/\/$/, "");
  const host = req.get("host") || "";
  return `${req.protocol}://${host}`;
};

// ─────────────────────────────────────────────────────────────────────────────
// Security defaults — every checkbox from the "Exam Security" panel.
// ─────────────────────────────────────────────────────────────────────────────
const DEFAULT_SECURITY = {
  fullscreenRequired: true,
  cameraRequired: false,
  microphoneRequired: false,
  browserLock: false,
  sebRequired: false,
  disableCopy: true,
  disablePaste: true,
  disableRightClick: true,
  detectTabSwitch: true,
  autoSubmit: true,
  shuffleQuestions: false,
  shuffleAnswers: false,
  recordViolations: true,
};

const mergeSecurity = (incoming = {}) => ({ ...DEFAULT_SECURITY, ...incoming });

// Statuses a student is allowed to enter/continue an exam in. "paused"
// deliberately excluded — a teacher pausing an exam should immediately stop
// new/continuing entries, even if the time window is technically still open.
const STUDENT_ENTERABLE_STATUSES = ["published", "scheduled", "active"];

const generateExamToken = () => {
  const rand = crypto.randomBytes(6).toString("hex").toUpperCase(); // 12 hex chars
  return `EXM-${rand.slice(0, 4)}-${rand.slice(4, 8)}-${rand.slice(8, 12)}`;
};

// Retries on the rare collision instead of trusting a single random draw.
const generateUniqueExamToken = async () => {
  for (let i = 0; i < 5; i++) {
    const candidate = generateExamToken();
    const exists = await Exam.findOne({ token: candidate }).select("_id").lean();
    if (!exists) return candidate;
  }
  throw new AppError("Could not generate a unique exam token, please retry", 500);
};

// ─────────────────────────────────────────────────────────────────────────────
// Teacher Endpoints
// ─────────────────────────────────────────────────────────────────────────────

export const createExam = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const {
    title, instructions, classId, questions,
    availableFrom, availableUntil, timeLimit,
    security,
  } = req.body;

  const token = await generateUniqueExamToken();

  const cls = await Class.findOne({ _id: classId, teacherId });
  if (!cls) {
    throw new AppError("Class not found or you do not have permission", 404);
  }

  // ── Availability window validation ────────────────────────────────────────
  //   1. Available From must be earlier than Available Until.
  //   2. Time Limit must be greater than zero.
  //   3. Required fields must not be empty.
  // We deliberately do NOT require (availableUntil - availableFrom) >=
  // timeLimit — a student who starts late is meant to be clamped down to
  // availableUntil (see startExamSession), which is expected, not an error.
  if (!availableFrom || !availableUntil) {
    throw new AppError("Available From and Available Until are required", 400);
  }

  const from = new Date(availableFrom);
  const until = new Date(availableUntil);
  if (isNaN(from.getTime()) || isNaN(until.getTime())) {
    throw new AppError("Invalid Available From / Available Until. Please use a valid datetime.", 400);
  }
  if (until <= from) {
    throw new AppError(
      `Available Until (${until.toLocaleString()}) must be after Available From (${from.toLocaleString()}). Please check your local timezone and adjust the times.`,
      400
    );
  }

  const parsedTimeLimit = Number(timeLimit);
  if (!parsedTimeLimit || parsedTimeLimit <= 0) {
    throw new AppError("Time Limit must be greater than zero.", 400);
  }

  const existingExam = await Exam.findOne({ token: token?.trim().toUpperCase() });
  if (existingExam) {
    throw new AppError("Exam token must be unique", 400);
  }

  if (!questions || questions.length === 0) {
    throw new AppError("Exam must contain at least one question", 400);
  }

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!q.question || q.question.trim() === "") {
      throw new AppError(`Question ${i + 1}: Question text is required`, 400);
    }
    if (!q.type) {
      throw new AppError(`Question ${i + 1}: Question type is required`, 400);
    }
    if (!q.marks || q.marks <= 0) {
      throw new AppError(`Question ${i + 1}: Marks must be greater than 0`, 400);
    }
    if (q.type === "mcq") {
      if (!q.options || q.options.length < 2 || q.options.some(o => !o || o.trim() === "")) {
        throw new AppError(`Question ${i + 1}: MCQ must have at least 2 non-empty options`, 400);
      }
      if (!q.answer || q.answer.trim() === "") {
        throw new AppError(`Question ${i + 1}: MCQ answer is required`, 400);
      }
    }
  }

  // Exams always start life as "draft" — the teacher explicitly publishes
  // (below) to enter the time-derived part of the lifecycle. Ignoring any
  // `status` the client sends here on purpose, so a stray payload can't skip
  // straight to "active"/"graded"/etc.
  const exam = await Exam.create({
    title,
    instructions: typeof instructions === "string" ? instructions.trim() : "",
    classId,
    teacherId,
    token: token.trim().toUpperCase(),
    availableFrom: from,
    availableUntil: until,
    timeLimit: parsedTimeLimit,
    questions,
    security: mergeSecurity(security),
    // Per-exam secret used to verify Safe Exam Browser's ConfigKeyHash
    // header when security.sebRequired is enabled. Generated unconditionally
    // (cheap) so a teacher can flip sebRequired on later without needing a
    // migration.
    sebConfigKey: crypto.randomBytes(24).toString("hex"),
    status: "draft",
  });

  res.status(201).json({
    status: "success",
    data: { exam },
  });
});

export const getTeacherExams = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const exams = await Exam.find({ teacherId }).populate("classId", "classCode").sort({ createdAt: -1 });

  // Bring every exam's status up to date before returning it — this is what
  // stops the dashboard from showing "active" for a window that already
  // closed. The background scheduler (examStatusScheduler.js) also does this
  // periodically, but syncing here guarantees correctness on every load even
  // if the scheduler isn't running.
  await syncExamStatuses(exams);

  res.status(200).json({
    status: "success",
    results: exams.length,
    data: { exams },
  });
});

export const getExamSubmissions = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findOne({ _id: examId, teacherId });
  if (!exam) {
    throw new AppError("Exam not found or you do not have permission", 404);
  }
  await syncSingleExamStatus(exam);

  const submissions = await Submission.find({ examId }).populate("studentId", "fullName email studentId universityId");

  res.status(200).json({
    status: "success",
    results: submissions.length,
    data: { submissions, exam },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Safe Exam Browser config download — teacher-only. Generates the .seb file
// students must open to access the exam. The file bakes in:
//   • the start URL (the student portal, pre-filled with this exam's token)
//   • lockdown settings (no reload, no right-click, spell-check off, etc.)
//   • `examKeySalt`, seeded with this exam's sebConfigKey, which SEB uses to
//     compute the X-SafeExamBrowser-ConfigKeyHash header on every request —
//     that's the header backend/utils/sebCheck.js verifies server-side.
//
// NOTE: this ships an unencrypted plist. SEB accepts unencrypted .seb files;
// production deployments that want tamper-resistance on the file itself
// should additionally encrypt it (SEB supports AES-256 with a settings
// password) — that's a config-file concern, not something this endpoint
// needs to change for the backend verification to keep working.
// ─────────────────────────────────────────────────────────────────────────────
export const downloadSebConfig = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findOne({ _id: examId, teacherId }).select("+sebConfigKey");
  if (!exam) {
    throw new AppError("Exam not found or you do not have permission", 404);
  }
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam does not require Safe Exam Browser. Enable it in Exam Security first.", 400);
  }

  const frontendUrl = getFrontendUrl(req);
  const startUrl = `${frontendUrl}/exam-portal?token=${exam.token}`;
  const plist = buildSebPlist(exam, startUrl);

  res.setHeader("Content-Type", "application/x-safeexambrowser-config");
  res.setHeader("Content-Disposition", `attachment; filename="${exam.token}.seb"`);
  res.send(plist);
});

// ─────────────────────────────────────────────────────────────────────────────
// Public SEB launch config — fetched by Safe Exam Browser ITSELF, not by the
// student's normal browser session. This is what makes the "one click,
// smooth experience" flow work:
//
//   Student clicks "Start Secure Exam"
//     -> frontend builds a sebs://<host>/api/exams/student/seb-launch?token=X
//        deep link and navigates to it
//     -> the OS hands off to the installed SEB app
//     -> SEB itself converts that back to https:// and fetches THIS route
//        to get the lockdown config + startURL
//     -> SEB opens startURL (the student portal) inside itself
//
// Because the request comes from the SEB *application process*, not the
// student's authenticated browser tab, it does NOT carry the student's JWT
// or session cookie -- so this route intentionally has NO `protect`
// middleware and does NOT check per-student enrollment. It only checks
// exam-level facts (does this token exist, does it require SEB, is the
// exam currently in an enterable time window). Real per-student
// authorization (login + enrollment + one-attempt checks) still happens
// exactly as before, inside SEB, once the student reaches the portal page
// and validates their token / logs in -- nothing downstream of that is
// weakened by this route existing.
//
// What this route deliberately does NOT expose: exam content, questions,
// answers, or student data -- only a startURL and generic lockdown flags.
// ─────────────────────────────────────────────────────────────────────────────
export const getStudentSebLaunchConfig = catchAsync(async (req, res) => {
  const { launchToken, token } = req.query;

  if (launchToken) {
    const launchRecord = await ExamLaunchToken.findOne({ token: launchToken }).populate({
      path: "examId",
      select: "+sebConfigKey title token status availableFrom availableUntil security",
    });
    if (!launchRecord || launchRecord.usedAt || launchRecord.expiresAt < new Date()) {
      throw new AppError("Invalid or expired launch token", 404);
    }

    const exam = launchRecord.examId;
    if (!exam?.security?.sebRequired) {
      throw new AppError("This exam does not require Safe Exam Browser.", 400);
    }

    await syncSingleExamStatus(exam);
    if (!STUDENT_ENTERABLE_STATUSES.includes(exam.status)) {
      throw new AppError("This exam is not currently available", 403);
    }
    const now = new Date();
    if (now < new Date(exam.availableFrom) || now > new Date(exam.availableUntil)) {
      throw new AppError("This exam is not currently open", 403);
    }

    if (process.env.DEBUG_SEB === "1") {
      try {
        console.log("[SEB_LAUNCH] incoming launchToken", {
          launchToken,
          examId: exam._id?.toString(),
          status: exam.status,
          availableFrom: exam.availableFrom,
          availableUntil: exam.availableUntil,
          url: `${req.protocol}://${req.get("host")}${req.originalUrl}`,
          headers: Object.keys(req.headers).filter(k => /host|user-agent|x-safeexam/i.test(k))
        });
      } catch (e) { }
    }

    const backendUrl = getBackendUrl(req);
    const startUrl = `${backendUrl}/api/v1/exams/session/${launchToken}`;
    const plist = buildSebPlist(exam, startUrl);

    res.setHeader("Content-Type", "application/x-safeexambrowser-config");
    res.setHeader("Content-Disposition", `attachment; filename="${exam.token}.seb"`);
    return res.send(plist);
  }

  if (!token?.trim()) {
    throw new AppError("Token is required", 400);
  }

  const exam = await Exam.findOne({ token: token.trim().toUpperCase() }).select("+sebConfigKey");
  if (!exam) {
    throw new AppError("Invalid exam token", 404);
  }
  if (process.env.DEBUG_SEB === "1") {
    try {
      console.log("[SEB_LAUNCH] incoming", {
        token: token.trim().toUpperCase(),
        examId: exam._id?.toString(),
        status: exam.status,
        availableFrom: exam.availableFrom,
        availableUntil: exam.availableUntil,
        url: `${req.protocol}://${req.get("host")}${req.originalUrl}`,
        headers: Object.keys(req.headers).filter(k => /host|user-agent|x-safeexam/i.test(k))
      });
    } catch (e) { }
  }
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam does not require Safe Exam Browser.", 400);
  }

  await syncSingleExamStatus(exam);
  if (!STUDENT_ENTERABLE_STATUSES.includes(exam.status)) {
    throw new AppError("This exam is not currently available", 403);
  }
  const now = new Date();
  if (now < new Date(exam.availableFrom) || now > new Date(exam.availableUntil)) {
    throw new AppError("This exam is not currently open", 403);
  }

  const frontendUrl = getFrontendUrl(req);
  const startUrl = `${frontendUrl}/exam-portal?token=${exam.token}&autostart=1`;
  const plist = buildSebPlist(exam, startUrl);

  res.setHeader("Content-Type", "application/x-safeexambrowser-config");
  res.setHeader("Content-Disposition", `attachment; filename="${exam.token}.seb"`);
  res.send(plist);
});



export const createExamLaunchToken = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const studentId = req.user._id;

  const exam = await Exam.findById(examId);
  if (!exam) throw new AppError("Exam not found", 404);
  if (!exam.security?.sebRequired) {
    throw new AppError("This exam does not require Safe Exam Browser", 400);
  }

  const token = crypto.randomBytes(24).toString("hex");
  await ExamLaunchToken.create({
    token,
    purpose: "seb",
    examId,
    studentId,
    expiresAt: new Date(Date.now() + 2 * 60 * 1000),
  });

  res.status(200).json({ status: "success", data: { launchToken: token } });
});

const SESSION_COOKIE_OPTS = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  maxAge: 6 * 60 * 60 * 1000,
};

export const consumeExamLaunchToken = catchAsync(async (req, res) => {
  const { launchToken } = req.params;

  const record = await ExamLaunchToken.findOne({ token: launchToken });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    return res
      .status(410)
      .send("This exam launch link has expired. Go back to the exam portal and click 'Start Secure Exam' again.");
  }

  record.usedAt = new Date();
  await record.save();

  const jwtToken = jwt.sign({ id: record.studentId }, process.env.JWT_SECRET, { expiresIn: "6h" });
  res.cookie("token", jwtToken, SESSION_COOKIE_OPTS); // match your login controller's cookie name exactly

  const frontendUrl = getFrontendUrl(req);
  res.redirect(`${frontendUrl}/exam-session/${record.examId}?autostart=1&fromSeb=1`);
});
// ─────────────────────────────────────────────────────────────────────────────
// Image upload — shared by Coding Lab, Design Lab, and Terminal Lab question
// editors. Route wraps this with `uploadImage.single("image")` (multer)
// before this handler runs, so req.file is already populated here.
// ─────────────────────────────────────────────────────────────────────────────
export const uploadExamImage = catchAsync(async (req, res) => {
  if (!req.file) {
    throw new AppError("No image file provided", 400);
  }
  const fileUrl = `${req.protocol}://${req.get("host")}/uploads/exam-images/${req.file.filename}`;
  res.status(200).json({ status: "success", data: { url: fileUrl } });
});

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

// Generates a *preview* only — never touches an exam or the question bank
// directly. The frontend previews, the teacher tweaks it, then it's saved to
// the Question Bank via bulk-import and added to an exam from the picker.
export const generateAiQuestions = catchAsync(async (req, res) => {
  const {
    topic,
    difficulty = "medium",
    types = ["mcq"],
    count = 5,
    language = "javascript",
  } = req.body;

  if (!topic?.trim()) {
    throw new AppError("Topic is required for AI generation", 400);
  }
  if (!process.env.GEMINI_API_KEY) {
    throw new AppError("AI service not configured. Set GEMINI_API_KEY in backend .env", 500);
  }

  const typeList = Array.isArray(types) && types.length ? types : ["mcq"];
  const lang = String(language || "javascript").toLowerCase();

  const systemPrompt = `You are an exam question generator for a university engineering platform.
Return ONLY valid JSON — no markdown fences, no commentary.
Schema: { "questions": [ { "type": "mcq"|"truefalse"|"essay"|"short_answer"|"programming"|"sql"|"html_css_js", "question": string, "explanation": string, "difficulty": "easy"|"medium"|"hard", "marks": number, "options"?: string[4], "answer"?: string|boolean, "starterCode"?: string, "programmingLanguage"?: string, "allowedLanguages"?: string[] } ] }
Generate ${count} questions about "${topic}" at "${difficulty}" difficulty, using ONLY these question types: ${typeList.join(", ")}. Distribute the count evenly across the allowed types.
CRITICAL: For type "programming", write the question and starterCode in ${lang} ONLY. Set programmingLanguage to "${lang}" and allowedLanguages to ["${lang}"]. Do not use a different language than ${lang}.`;

  const geminiRes = await fetch(`${GEMINI_URL}?key=${process.env.GEMINI_API_KEY}`, {
    method: "POST",
    signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: `Generate exam questions about ${topic}` }] }],
      generationConfig: { temperature: 0.5, maxOutputTokens: 4096 },
    }),
  });

  const data = await geminiRes.json();
  if (!geminiRes.ok) {
    throw new AppError(data?.error?.message || "AI generation failed", geminiRes.status);
  }

  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
  const cleaned = raw.replace(/```json|```/g, "").trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new AppError("AI returned invalid JSON. Try again with a simpler topic.", 502);
  }

  const questions = (parsed.questions || []).map(q => {
    const isProg = q.type === "programming";
    const progLang = isProg
      ? (q.programmingLanguage || lang).toLowerCase()
      : undefined;
    return {
      type: q.type,
      question: q.question,
      explanation: q.explanation || "",
      difficulty: q.difficulty || difficulty,
      topic,
      marks: q.marks || 1,
      options: q.type === "mcq" ? (q.options || ["", "", "", ""]) : undefined,
      answer: q.answer,
      programmingLanguage: progLang,
      allowedLanguages: isProg ? [progLang] : q.type === "sql" ? ["sql"] : q.type === "html_css_js" ? ["html", "css", "javascript"] : undefined,
      starterCode: ["programming", "sql", "html_css_js"].includes(q.type)
        ? (q.starterCode || (isProg && progLang === "python"
          ? "def solution():\n    pass\n\nprint(solution())"
          : "// Write your solution here"))
        : undefined,
    };
  });

  res.status(200).json({ status: "success", data: { questions } });
});

export const getTeacherExamAnalytics = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const exams = await Exam.find({ teacherId }).select(
    "title token status questions timeLimit availableFrom availableUntil createdAt"
  );
  await syncExamStatuses(exams);

  const examIds = exams.map(e => e._id);
  const submissions = await Submission.find({ examId: { $in: examIds } })
    .populate("studentId", "fullName email studentId universityId")
    .populate("examId", "title");

  const totalSubmissions = submissions.length;
  const violationCount = submissions.reduce((sum, s) => sum + (s.cheatingLogs?.length || 0), 0);
  const avgScore =
    totalSubmissions > 0
      ? submissions.reduce((sum, s) => sum + (s.totalScore || 0), 0) / totalSubmissions
      : 0;

  const securityEvents = submissions.flatMap(s =>
    (s.cheatingLogs || []).map(log => ({
      student: s.studentId?.fullName || "Unknown",
      exam: s.examId?.title || "Exam",
      action: log.action,
      timestamp: log.timestamp,
    }))
  );

  res.status(200).json({
    status: "success",
    data: {
      summary: {
        totalExams: exams.length,
        activeExams: exams.filter(e => e.status === "active").length,
        totalSubmissions,
        violationCount,
        avgScore: Math.round(avgScore * 10) / 10,
      },
      exams,
      submissions,
      securityEvents: securityEvents.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 50),
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Manual lifecycle transitions — everything here is an explicit teacher
// action. Time-derived transitions (scheduled/active/expired) and
// grading-derived ones (grading/graded) are never set directly; they're
// recomputed by examLifecycle.service.js and only ever land here as the
// *starting* status a manual action is allowed to move away from.
// ─────────────────────────────────────────────────────────────────────────────

export const publishExam = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findOne({ _id: examId, teacherId });
  if (!exam) {
    throw new AppError("Exam not found or you do not have permission", 404);
  }
  if (exam.status !== "draft") {
    throw new AppError(`Cannot publish an exam that's already "${exam.status}".`, 400);
  }
  if (new Date(exam.availableUntil) <= new Date(exam.availableFrom)) {
    throw new AppError("Cannot publish: Available Until must be after Available From.", 400);
  }
  if (!exam.timeLimit || exam.timeLimit <= 0) {
    throw new AppError("Cannot publish: Time Limit must be greater than zero.", 400);
  }
  if (!exam.questions || exam.questions.length === 0) {
    throw new AppError("Cannot publish: exam must contain at least one question.", 400);
  }

  exam.status = "published";
  exam.publishedAt = new Date();
  await exam.save();

  // Immediately resolve published → scheduled/active based on the clock,
  // so the response the teacher sees is already accurate.
  await syncSingleExamStatus(exam);

  res.status(200).json({ status: "success", data: { exam } });
});

export const pauseExam = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findOne({ _id: examId, teacherId });
  if (!exam) throw new AppError("Exam not found or you do not have permission", 404);

  if (!["published", "scheduled", "active"].includes(exam.status)) {
    throw new AppError(`Cannot pause an exam that's currently "${exam.status}".`, 400);
  }

  exam.status = "paused";
  exam.pausedAt = new Date();
  await exam.save();

  res.status(200).json({ status: "success", data: { exam } });
});

export const resumeExam = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findOne({ _id: examId, teacherId });
  if (!exam) throw new AppError("Exam not found or you do not have permission", 404);

  if (exam.status !== "paused") {
    throw new AppError(`Cannot resume an exam that's currently "${exam.status}".`, 400);
  }

  exam.resumedAt = new Date();
  // Hand back to the clock — re-derive whatever it should actually be now
  // (scheduled / active / expired / grading / graded), rather than assuming
  // "active".
  exam.status = "active"; // provisional; syncSingleExamStatus corrects it below
  await exam.save();
  await syncSingleExamStatus(exam);

  res.status(200).json({ status: "success", data: { exam } });
});

export const publishResults = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findOne({ _id: examId, teacherId });
  if (!exam) throw new AppError("Exam not found or you do not have permission", 404);

  if (exam.status !== "graded") {
    throw new AppError(`Cannot publish results until grading is complete (currently "${exam.status}").`, 400);
  }

  exam.status = "results_published";
  exam.resultsPublishedAt = new Date();
  await exam.save();

  res.status(200).json({ status: "success", data: { exam } });
});

export const archiveExam = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findOne({ _id: examId, teacherId });
  if (!exam) throw new AppError("Exam not found or you do not have permission", 404);

  if (exam.status === "archived") {
    throw new AppError("Exam is already archived.", 400);
  }

  exam.status = "archived";
  exam.archivedAt = new Date();
  await exam.save();

  res.status(200).json({ status: "success", data: { exam } });
});

export const gradeSubmission = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId, submissionId } = req.params;
  const { answersUpdate, status } = req.body;

  const exam = await Exam.findOne({ _id: examId, teacherId });
  if (!exam) {
    throw new AppError("Exam not found or you do not have permission", 404);
  }

  const submission = await Submission.findOne({ _id: submissionId, examId });
  if (!submission) {
    throw new AppError("Submission not found", 404);
  }

  if (answersUpdate && Array.isArray(answersUpdate)) {
    answersUpdate.forEach(update => {
      const ans = submission.answers.find(a => a.questionId.toString() === update.questionId);
      const question = exam.questions.id(update.questionId);
      if (ans && question) {
        // SECURITY: clamp teacher-entered score to the question's max marks so a
        // typo (or a tampered client request) can't inflate a student's total
        // beyond what the question is actually worth.
        const clampedScore = Math.max(0, Math.min(Number(update.score) || 0, question.marks));
        submission.totalScore -= ans.score || 0;
        ans.score = clampedScore;
        ans.feedback = update.feedback || "";
        submission.totalScore += ans.score;
      }
    });
  }

  submission.status = status || "graded";
  submission.needsReview = false; // teacher just graded it — no longer pending

  await submission.save();

  // The exam might now have every submission graded — recheck immediately
  // so "grading" can advance straight to "graded" without waiting for the
  // next scheduled sync pass.
  await recheckGradingCompletion(examId);

  res.status(200).json({
    status: "success",
    data: { submission }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Student Endpoints
// ─────────────────────────────────────────────────────────────────────────────

export const validateExamToken = catchAsync(async (req, res) => {
  const { token } = req.body;
  const studentId = req.user._id;

  if (!token?.trim()) {
    throw new AppError("Token is required", 400);
  }

  // NOTE: token validation is a natural target for brute-forcing (tokens look
  // like short human-typed codes, e.g. "CS101-MID"). This route should sit
  // behind an IP + per-user rate limiter (e.g. express-rate-limit) at the
  // router level — this cannot be fixed inside the controller alone.

  const exam = await Exam.findOne({ token: token.trim().toUpperCase() })
    .select("+sebConfigKey")
    .populate({ path: "classId", select: "status" });
  if (!exam) {
    throw new AppError("Invalid exam token", 404);
  }

  // SEB gate — still runs, unconditionally, before anything else touches
  // this exam. No env-var bypass exists anymore — a bypass flag like the
  // old DEBUG_SEB_DEV_BYPASS is a standing hole: if it ever leaks into a
  // real deployment's env config, it silently turns off Safe Exam Browser
  // enforcement for every student with no signal that it happened.
  assertSebIfRequired(exam, req);
  await assertStudentCanAccessExam(req.user, exam);

  await syncSingleExamStatus(exam);

  if (!STUDENT_ENTERABLE_STATUSES.includes(exam.status)) {
    throw new AppError(
      exam.status === "paused"
        ? "This exam is currently paused by your instructor"
        : "This exam is not currently available",
      403
    );
  }

  const now = new Date();
  if (now < new Date(exam.availableFrom)) {
    throw new AppError("This exam is not available yet", 403);
  }
  if (now > new Date(exam.availableUntil)) {
    throw new AppError("This exam is no longer available", 403);
  }

  const existingSubmission = await Submission.findOne({ examId: exam._id, studentId });
  if (
    existingSubmission &&
    ["submitted", "auto-graded", "manual-review", "graded", "published"].includes(existingSubmission.status)
  ) {
    throw new AppError("You have already submitted this exam", 403);
  }

  res.status(200).json({
    status: "success",
    data: {
      examId: exam._id,
      title: exam.title,
      timeLimit: exam.timeLimit,
      availableUntil: exam.availableUntil,
      security: exam.security,
      questionsCount: exam.questions.length
    },
  });
});

export const startExamSession = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const studentId = req.user._id;

  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid exam id", 400);
  }

  const exam = await Exam.findById(examId)
    .select("+sebConfigKey")
    .populate({ path: "classId", select: "status" });
  // User schema uses `name` + `universityId` (not fullName/studentId).
  const User = (await import("../model/User.js")).default;
  const studentUser = await User.findById(studentId).select("name universityId email").lean();
  if (!exam) throw new AppError("Exam not found", 404);

  // SEB gate — re-checked here independently of validateExamToken, so a
  // student can't verify the token in SEB, then hand the flow off to a
  // plain Chrome tab to actually start the session. No bypass flag.
  assertSebIfRequired(exam, req);
  await assertStudentCanAccessExam(req.user, exam);

  await syncSingleExamStatus(exam);

  if (!STUDENT_ENTERABLE_STATUSES.includes(exam.status)) {
    throw new AppError(
      exam.status === "paused" ? "This exam is currently paused by your instructor" : "Exam is not active",
      403
    );
  }

  const now = new Date();
  if (now < new Date(exam.availableFrom) || now > new Date(exam.availableUntil)) {
    throw new AppError("This exam is not currently open", 403);
  }

  let submission = await Submission.findOne({ examId, studentId });
  if (submission?.status === "in-progress" && submission.sessionEndsAt <= new Date()) {
    await finalizeExpiredSubmission({ exam, submissionId: submission._id, examId, studentId });
    throw new AppError("This exam attempt has expired.", 410);
  }

  if (submission && ["auto-graded", "manual-review", "graded", "published"].includes(submission.status)) {
    throw new AppError("You have already submitted this exam", 403);
  }

  if (submission && submission.status === "submitted") {
    throw new AppError("You have already submitted this exam", 403);
  }

  if (!submission) {
    // TIMER INTEGRITY: the per-student deadline is computed ONCE, server-side,
    // at first start:
    //
    //   studentDeadline = min(studentStart + timeLimit, availableUntil)
    //
    const startedAt = new Date();
    const timeLimitEnd = new Date(startedAt.getTime() + exam.timeLimit * 60 * 1000);
    const sessionEndsAt = new Date(Math.min(timeLimitEnd.getTime(), new Date(exam.availableUntil).getTime()));

    submission = await Submission.create({
      examId,
      studentId,
      status: "in-progress",
      startedAt,
      sessionEndsAt,
    });
  }

  const shuffle = arr => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  let questionsForStudent = exam.questions.map(q => ({
    _id: q._id,
    type: q.type,
    question: q.question,
    image: q.image,
    options: exam.security?.shuffleAnswers && q.options ? shuffle(q.options) : q.options,
    marks: q.marks,
    environment: q.environment,
    starterCode: q.starterCode,
    allowedLanguages: q.allowedLanguages,
    wordLimit: q.wordLimit,
    designResources: q.designResources,
    designColors: q.designColors,
    designTemplates: q.designTemplates,
    sqlSchema: q.sqlSchema,
    hints: q.hints,
    // NOTE: `answer` is intentionally never included here — do not add it.
  }));

  if (exam.security?.shuffleQuestions) {
    questionsForStudent = shuffle(questionsForStudent);
  }

  res.status(200).json({
    status: "success",
    data: {
      exam: {
        _id: exam._id,
        title: exam.title,
        instructions: exam.instructions || "",
        timeLimit: exam.timeLimit,
        endTime: submission.sessionEndsAt,
        security: exam.security,
        questions: questionsForStudent
      },
      submissionId: submission._id,
      answers: submission.answers,
      answerRevision: submission.answerRevision || 0,
      serverTime: new Date().toISOString(),
      studentName: studentUser?.name || "",
      studentId: studentUser?.universityId || "",
    },
  });
});

export const getExamSessionStatus = catchAsync(async (req, res) => {
  const data = await getStudentExamSessionStatus({
    examId: req.params.examId,
    user: req.user,
    request: req,
  });
  res.status(200).json({ status: "success", data });
});

export const submitExam = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const studentId = req.user._id;
  const { answers } = req.body;
  const clientRevision = req.body?.clientRevision;
  if (!Array.isArray(answers)) {
    throw new AppError("Answers must be an array.", 400);
  }
  if (
    clientRevision !== undefined &&
    (!Number.isSafeInteger(clientRevision) || clientRevision < 1)
  ) {
    throw new AppError("Answer revision is invalid.", 400);
  }
  if (answers.some((answer) => !answer || typeof answer !== "object" || Array.isArray(answer))) {
    throw new AppError("Every answer must be an object.", 400);
  }

  const exam = await Exam.findById(examId).select("+sebConfigKey");
  if (!exam) throw new AppError("Exam not found", 404);

  // SEB gate — a student who closes SEB partway through must not be able to
  // submit from a plain browser either.
  assertSebIfRequired(exam, req);

  const submission = await Submission.findOne({ examId, studentId });
  if (!submission) {
    throw new AppError("No active exam session found for this exam", 404);
  }

  if (submission.status !== "in-progress") {
    throw new AppError("This exam has already been submitted", 403);
  }

  if (new Date(submission.sessionEndsAt) <= new Date()) {
    await finalizeExpiredSubmission({ exam, submissionId: submission._id, examId, studentId });
    throw new AppError("The exam deadline has passed. Saved answers were finalized.", 410);
  }

  const { processedAnswers, totalAutoScore, totalMaxMarks, status, needsReview } =
    autoGradeSubmission(exam, answers);
  const update = {
    answers: processedAnswers,
    totalAutoScore,
    totalScore: totalAutoScore,
    totalMaxMarks,
    status,
    needsReview,
    submittedAt: new Date(),
  };
  if (clientRevision !== undefined) update.answerRevision = clientRevision;

  if (exam.security?.recordViolations !== false && submission.cheatingLogs?.length >= 3) {
    update.flags = [...new Set([...(submission.flags || []), "violations"])];
  }

  const finalizeFilter = {
      _id: submission._id,
      examId,
      studentId,
      status: "in-progress",
      $expr: { $gt: ["$sessionEndsAt", "$$NOW"] },
  };
  if (clientRevision !== undefined) {
    finalizeFilter.$or = [
      { answerRevision: { $lte: clientRevision } },
      { answerRevision: { $exists: false } },
    ];
  }
  const finalized = await Submission.findOneAndUpdate(
    finalizeFilter,
    { $set: update },
    { new: true, runValidators: true },
  );

  if (!finalized) {
    const latest = await Submission.findOne({ _id: submission._id, examId, studentId });
    if (latest?.status === "in-progress") {
      if (
        clientRevision !== undefined &&
        latest.sessionEndsAt > new Date() &&
        latest.answerRevision > clientRevision
      ) {
        throw new AppError("A newer answer update has already been saved.", 409);
      }
      await finalizeExpiredSubmission({ exam, submissionId: submission._id, examId, studentId });
      throw new AppError("The exam deadline has passed. Saved answers were finalized.", 410);
    }
    throw new AppError("This exam has already been submitted", 403);
  }

  res.status(200).json({
    status: "success",
    message: "Exam submitted successfully",
    data: { submission: finalized },
  });
});

export const logCheating = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const studentId = req.user._id;
  const { action } = req.body;

  const CHEATING_ACTION_ALIAS = {
    "tab-switch": "tab_switch",
    "fullscreen-exit": "exit_fullscreen",
    "devtools-open": "devtools_suspected",
    "clipboard-blocked": "clipboard_blocked",
    "duplicate-tab": "duplicate_tab",
    "copy-blocked": "copy_blocked",
    "paste-blocked": "paste_blocked",
    "right-click-blocked": "right_click_blocked",
    "camera-lost": "camera_lost",
    "microphone-lost": "microphone_lost",
  };

  const VALID_CHEATING_ACTIONS = [
    "tab_switch", "exit_fullscreen", "devtools_suspected", "clipboard_blocked",
    "copy_blocked", "paste_blocked", "right_click_blocked", "shortcut_blocked",
    "duplicate_tab", "window_blur", "camera_lost", "microphone_lost",
    // NEW — emitted by the frontend when it detects it's no longer running
    // inside Safe Exam Browser (see useExamSecurity / StudentExamSession).
    "seb_lost",
  ];

  const normalizedAction = action && CHEATING_ACTION_ALIAS[action] ? CHEATING_ACTION_ALIAS[action] : action;
  if (!VALID_CHEATING_ACTIONS.includes(normalizedAction)) {
    throw new AppError("Invalid violation action", 400);
  }

  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid exam id", 400);
  }

  const submission = await Submission.findOne({ examId, studentId });
  if (!submission || !["in-progress", "submitted"].includes(submission.status)) {
    throw new AppError("No active exam session found", 404);
  }

  const exam = await Exam.findById(examId).select("security +sebConfigKey");

  // SEB gate — logging a violation is itself a student-facing endpoint, so
  // if SEB is required and this call didn't come from it, reject it too
  // (rather than silently recording a violation from an already-abandoned
  // SEB session while the student is now free in Chrome).
  assertSebIfRequired(exam, req);

  if (exam?.security?.recordViolations === false) {
    return res.status(200).json({
      status: "success",
      recorded: false,
      data: { recorded: false },
    });
  }

  submission.cheatingLogs.push({ action: normalizedAction, timestamp: Date.now() });
  await submission.save();

  res.status(200).json({
    status: "success",
    recorded: true,
    data: { recorded: true },
  });
});

export const autosaveExam = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const studentId = req.user._id;
  const { answers } = req.body;
  const clientRevision = req.body?.clientRevision;
  if (!Array.isArray(answers)) {
    throw new AppError("Answers must be an array.", 400);
  }
  if (
    clientRevision !== undefined &&
    (!Number.isSafeInteger(clientRevision) || clientRevision < 1)
  ) {
    throw new AppError("Answer revision is invalid.", 400);
  }
  if (answers.some((answer) => !answer || typeof answer !== "object" || Array.isArray(answer))) {
    throw new AppError("Every answer must be an object.", 400);
  }

  const exam = await Exam.findById(examId).select("+sebConfigKey");
  if (!exam) {
    throw new AppError("Exam not found", 404);
  }

  // SEB gate — autosave runs continuously during the exam, so this is the
  // check most likely to actually catch a mid-exam SEB → Chrome switch in
  // real time (it fires every few seconds rather than only at entry/submit).
  assertSebIfRequired(exam, req);

  const submission = await Submission.findOne({ examId, studentId });
  if (!submission) {
    throw new AppError("No active exam session found for this exam", 404);
  }

  if (submission.status !== "in-progress") {
    throw new AppError("This exam has already been submitted", 403);
  }

  if (new Date(submission.sessionEndsAt) <= new Date()) {
    await finalizeExpiredSubmission({ exam, submissionId: submission._id, examId, studentId });
    throw new AppError("The exam deadline has passed. Saved answers were finalized.", 410);
  }

  const normalizedAnswers = answers.map(ans => ({
    questionId: ans.questionId,
    type: ans.type,
    answer: ans.answer,
    codeOutput: ans.codeOutput,
  }));
  const autosaveFilter = {
      _id: submission._id,
      examId,
      studentId,
      status: "in-progress",
      $expr: { $gt: ["$sessionEndsAt", "$$NOW"] },
  };
  const update = { answers: normalizedAnswers };
  if (clientRevision !== undefined) {
    autosaveFilter.$or = [
      { answerRevision: { $lt: clientRevision } },
      { answerRevision: { $exists: false } },
    ];
    update.answerRevision = clientRevision;
  }
  const saved = await Submission.findOneAndUpdate(
    autosaveFilter,
    { $set: update },
    { new: true, runValidators: true },
  );
  if (!saved) {
    const latest = await Submission.findOne({ _id: submission._id, examId, studentId });
    if (latest?.status === "in-progress") {
      if (
        clientRevision !== undefined &&
        latest.sessionEndsAt > new Date() &&
        latest.answerRevision >= clientRevision
      ) {
        throw new AppError("A newer answer update has already been saved.", 409);
      }
      await finalizeExpiredSubmission({ exam, submissionId: submission._id, examId, studentId });
      throw new AppError("The exam deadline has passed. Saved answers were finalized.", 410);
    }
    throw new AppError("This exam has already been submitted", 403);
  }

  res.status(200).json({
    status: "success",
    message: "Autosaved successfully",
    data: { answerRevision: saved.answerRevision || clientRevision || 0 },
  });
});
// ─── Practical camera heartbeat (not ML face AI) ─────────────────────────────
// Student sends cameraOk + optional JPEG data-URL snapshot periodically.
// Teacher live monitor polls these fields — flags missing camera for review.
export const proctorHeartbeat = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const studentId = req.user._id;
  const input = req.body || {};
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !["cameraOk", "snapshot", "note"].includes(key)) ||
    typeof input.cameraOk !== "boolean" ||
    (input.snapshot !== undefined &&
      (typeof input.snapshot !== "string" ||
        input.snapshot.length > 380_000 ||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/i.test(input.snapshot))) ||
    (input.note !== undefined &&
      !["camera_lost", "camera_denied", "camera_unavailable"].includes(input.note))
  ) {
    throw new AppError("Camera status update is invalid.", 400);
  }
  const { cameraOk, snapshot, note } = input;

  const exam = await Exam.findById(examId)
    .select("+sebConfigKey")
    .populate({ path: "classId", select: "status" });
  if (!exam) throw new AppError("Exam not found", 404);
  assertSebIfRequired(exam, req);
  if (!exam.security?.cameraRequired) {
    throw new AppError("Camera monitoring is not required for this exam.", 403);
  }
  await assertExamCurrentlyEnterable(exam);
  await assertStudentCanAccessExam(req.user, exam);

  const submission = await Submission.findOne({ examId, studentId, status: "in-progress" });
  if (!submission) throw new AppError("No active exam session", 404);
  if (!submission.sessionEndsAt || new Date(submission.sessionEndsAt) <= new Date()) {
    throw new AppError("The exam deadline has passed.", 410);
  }

  submission.proctoring = submission.proctoring || {};
  submission.proctoring.cameraOk = cameraOk;
  submission.proctoring.lastHeartbeat = new Date();
  if (typeof snapshot === "string") {
    submission.proctoring.lastSnapshot = snapshot;
    submission.proctoring.snapshotAt = new Date();
  }
  if (!cameraOk) {
    submission.cheatingLogs.push({
      action: note || "camera_lost",
      timestamp: new Date(),
    });
  }
  await submission.save();

  res.status(200).json({
    status: "success",
    recorded: true,
    data: { recorded: true },
  });
});

export const getExamLiveMonitor = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { examId } = req.params;

  const exam = await Exam.findOne({ _id: examId, teacherId }).select("title status security token");
  if (!exam) throw new AppError("Exam not found or you do not have permission", 404);

  const submissions = await Submission.find({ examId })
    .populate("studentId", "name email universityId")
    .select("status startedAt submittedAt cheatingLogs proctoring totalScore")
    .lean();

  const STALE_MS = 45_000;
  const now = Date.now();

  const students = submissions.map((s) => {
    const hb = s.proctoring?.lastHeartbeat ? new Date(s.proctoring.lastHeartbeat).getTime() : 0;
    const online = s.status === "in-progress" && hb > 0 && now - hb < STALE_MS;
    return {
      submissionId: s._id,
      studentName: s.studentId?.name || "Unknown",
      studentEmail: s.studentId?.email || "",
      universityId: s.studentId?.universityId || "",
      status: s.status,
      startedAt: s.startedAt,
      submittedAt: s.submittedAt,
      cameraOk: Boolean(s.proctoring?.cameraOk) && online,
      online,
      lastHeartbeat: s.proctoring?.lastHeartbeat || null,
      snapshotAt: s.proctoring?.snapshotAt || null,
      lastSnapshot: s.proctoring?.lastSnapshot || null,
      violationCount: s.cheatingLogs?.length || 0,
      recentViolations: (s.cheatingLogs || []).slice(-5).reverse(),
    };
  });

  res.status(200).json({
    status: "success",
    data: {
      exam: { _id: exam._id, title: exam.title, status: exam.status, cameraRequired: !!exam.security?.cameraRequired },
      counts: {
        total: students.length,
        inProgress: students.filter((s) => s.status === "in-progress").length,
        online: students.filter((s) => s.online).length,
        cameraMissing: students.filter((s) => s.status === "in-progress" && !s.cameraOk).length,
      },
      students,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Fault/Exit Tracking — Records when student exits, loses fullscreen, etc.
// 3 exits = exam auto-submits. Linux users can exit and re-enter normally
// up to the fault limit.
// ─────────────────────────────────────────────────────────────────────────────

export const recordExamFault = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const studentId = req.user._id;
  const { reason = "window_blur", currentQuestionId = null } = req.body;

  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid exam id", 400);
  }

  const exam = await Exam.findById(examId).select("+sebConfigKey");
  if (!exam) throw new AppError("Exam not found", 404);

  // SEB gate — faults logged by student browser, so if SEB required, must come from SEB
  assertSebIfRequired(exam, req);

  const submission = await Submission.findOne({ examId, studentId });
  if (!submission || !["in-progress", "submitted"].includes(submission.status)) {
    return res.status(200).json({ status: "success", message: "No active session" });
  }

  // If already auto-submitted, don't accept more faults
  if (submission.autoSubmittedDueToFaults) {
    return res.status(403).json({ status: "error", message: "Exam already auto-submitted due to faults" });
  }

  // Increment fault counter
  submission.faultCount = (submission.faultCount || 0) + 1;
  submission.faultLog.push({
    timestamp: new Date(),
    reason,
    lastAnswerId: currentQuestionId,
  });

  // Check if we've hit the limit (default 3)
  if (submission.faultCount >= (submission.maxFaults || 3)) {
    // Auto-submit the exam
    submission.autoSubmittedDueToFaults = true;
    submission.status = "submitted";
    submission.submittedAt = new Date();

    // Auto-grade if possible
    const { processedAnswers, totalAutoScore, totalMaxMarks, status, needsReview } =
      autoGradeSubmission(exam, submission.answers || []);

    submission.answers = processedAnswers;
    submission.totalAutoScore = totalAutoScore;
    submission.totalScore = totalAutoScore;
    submission.totalMaxMarks = totalMaxMarks;
    submission.status = status;
    submission.needsReview = needsReview;

    if (exam.security?.recordViolations !== false) {
      submission.flags = [...new Set([...(submission.flags || []), "auto-submitted-faults"])];
    }

    await submission.save();

    return res.status(200).json({
      status: "success",
      message: "Exam auto-submitted due to fault limit",
      data: {
        faultCount: submission.faultCount,
        maxFaults: submission.maxFaults || 3,
        autoSubmitted: true,
        submission,
      },
    });
  }

  await submission.save();

  res.status(200).json({
    status: "success",
    message: `Fault recorded (${submission.faultCount}/${submission.maxFaults || 3})`,
    data: {
      faultCount: submission.faultCount,
      maxFaults: submission.maxFaults || 3,
      autoSubmitted: false,
      remainingAttempts: (submission.maxFaults || 3) - submission.faultCount,
    },
  });
});

export const getFaultStatus = catchAsync(async (req, res) => {
  const { examId } = req.params;
  const studentId = req.user._id;

  if (!mongoose.isValidObjectId(examId)) {
    throw new AppError("Invalid exam id", 400);
  }

  const exam = await Exam.findById(examId).select("+sebConfigKey");
  if (!exam) throw new AppError("Exam not found", 404);

  assertSebIfRequired(exam, req);

  const submission = await Submission.findOne({ examId, studentId });
  if (!submission || !["in-progress", "submitted"].includes(submission.status)) {
    return res.status(404).json({ status: "error", message: "No active session" });
  }

  res.status(200).json({
    status: "success",
    data: {
      faultCount: submission.faultCount || 0,
      maxFaults: submission.maxFaults || 3,
      autoSubmitted: submission.autoSubmittedDueToFaults || false,
      remainingAttempts: (submission.maxFaults || 3) - (submission.faultCount || 0),
      faultLog: submission.faultLog || [],
    },
  });
});
