import QuestionBank from "../model/QuestionBank.js";
import { AppError }   from "../utils/AppError.js";
import { catchAsync }  from "../utils/catchAsync.js";

// ─── GET /api/question-bank ──────────────────────────────────────────────────
export const listQuestions = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const {
    search, type, difficulty, topic, tags, programmingLanguage,
    courseId, classId, semester, isFavorite,
    isArchived = "false",
    sortBy = "createdAt", order = "desc",
    page = 1, limit = 20,
  } = req.query;

  const filter = { teacherId, isArchived: isArchived === "true" };
  if (type)       filter.type       = type;
  if (difficulty) filter.difficulty = difficulty;
  if (topic)      filter.topic      = { $regex: topic, $options: "i" };
  if (programmingLanguage)   filter.programmingLanguage   = programmingLanguage;
  if (courseId)   filter.courseId   = courseId;
  if (classId)    filter.classId    = classId;
  if (semester)   filter.semester   = semester;
  if (isFavorite === "true") filter.isFavorite = true;
  if (tags)       filter.tags       = { $in: tags.split(",").map((t) => t.trim()) };
  if (search)     filter.$text      = { $search: search };

  const skip = (Number(page) - 1) * Number(limit);
  const sortDir = order === "asc" ? 1 : -1;

  const [questions, total] = await Promise.all([
    QuestionBank.find(filter)
      .sort({ [sortBy]: sortDir })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    QuestionBank.countDocuments(filter),
  ]);

  res.json({
    status: "success",
    results: questions.length,
    total,
    page: Number(page),
    pages: Math.ceil(total / Number(limit)),
    data: { questions },
  });
});

// ─── POST /api/question-bank ─────────────────────────────────────────────────
export const createQuestion = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const question  = await QuestionBank.create({ ...req.body, teacherId });
  res.status(201).json({ status: "success", data: { question } });
});

// ─── GET /api/question-bank/:id ──────────────────────────────────────────────
export const getQuestion = catchAsync(async (req, res) => {
  const { id } = req.params;
  const teacherId = req.user._id;
  const question = await QuestionBank.findOne({ _id: id, teacherId }).lean();
  if (!question) throw new AppError("Question not found", 404);
  res.json({ status: "success", data: { question } });
});

// ─── PUT /api/question-bank/:id ──────────────────────────────────────────────
export const updateQuestion = catchAsync(async (req, res) => {
  const { id } = req.params;
  const teacherId = req.user._id;

  const question = await QuestionBank.findOneAndUpdate(
    { _id: id, teacherId },
    { $set: req.body },
    { returnDocument: "after", runValidators: true }
  );
  if (!question) throw new AppError("Question not found", 404);
  res.json({ status: "success", data: { question } });
});

// ─── DELETE /api/question-bank/:id (soft-archive) ────────────────────────────
export const archiveQuestion = catchAsync(async (req, res) => {
  const { id } = req.params;
  const teacherId = req.user._id;
  const question = await QuestionBank.findOneAndUpdate(
    { _id: id, teacherId },
    { $set: { isArchived: true } },
    { returnDocument: "after" }
  );
  if (!question) throw new AppError("Question not found", 404);
  res.json({ status: "success", message: "Question archived" });
});

// ─── POST /api/question-bank/:id/duplicate ───────────────────────────────────
export const duplicateQuestion = catchAsync(async (req, res) => {
  const { id } = req.params;
  const teacherId = req.user._id;
  const original = await QuestionBank.findOne({ _id: id, teacherId }).lean();
  if (!original) throw new AppError("Question not found", 404);

  const { _id, createdAt, updatedAt, usageCount, ...rest } = original;
  const clone = await QuestionBank.create({ ...rest, question: `[Copy] ${rest.question}`, usageCount: 0 });
  res.status(201).json({ status: "success", data: { question: clone } });
});

// ─── POST /api/question-bank/:id/favorite ────────────────────────────────────
export const toggleFavorite = catchAsync(async (req, res) => {
  const { id } = req.params;
  const teacherId = req.user._id;
  const q = await QuestionBank.findOne({ _id: id, teacherId });
  if (!q) throw new AppError("Question not found", 404);
  q.isFavorite = !q.isFavorite;
  await q.save();
  res.json({ status: "success", data: { isFavorite: q.isFavorite } });
});

// ─── POST /api/question-bank/bulk-import ─────────────────────────────────────
// body: { questions: [...] }
// Used by: (1) manual JSON import, and (2) the AI Question Generator's
// "Preview & Save to Question Bank" step — the AI panel never writes to an
// exam directly, it only ever lands questions here.
export const bulkImport = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { questions = [] } = req.body;
  if (!questions.length) throw new AppError("No questions provided", 400);

  const docs = questions.map((q) => ({ ...q, teacherId, usageCount: 0, isArchived: false }));
  const inserted = await QuestionBank.insertMany(docs, { ordered: false });
  res.status(201).json({ status: "success", results: inserted.length, data: { questions: inserted } });
});

// ─── POST /api/question-bank/mark-used ───────────────────────────────────────
// body: { ids: [questionBankId, ...] }
// Called by the exam builder right after the teacher adds selected Question
// Bank items to an exam, so "usage count" reflects real usage across exams.
// Non-fatal by design — if this fails, the exam add-flow should still
// succeed; the caller shouldn't block on this.
export const markQuestionsUsed = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const { ids = [] } = req.body;
  const validIds = ids.filter((id) => mongoose.isValidObjectId(id));
  if (!validIds.length) throw new AppError("No valid question ids provided", 400);

  await QuestionBank.updateMany(
    { _id: { $in: validIds }, teacherId },
    { $inc: { usageCount: 1 } }
  );

  res.json({ status: "success" });
});

// ─── GET /api/question-bank/export ───────────────────────────────────────────
export const exportQuestions = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const questions = await QuestionBank.find({ teacherId, isArchived: false }).lean();
  res.setHeader("Content-Disposition", "attachment; filename=question-bank.json");
  res.setHeader("Content-Type", "application/json");
  res.send(JSON.stringify({ questions }, null, 2));
});