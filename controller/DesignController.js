import mongoose from "mongoose";
import Design from "../model/Design.model.js";
import Exam from "../model/Exam.js";
import Submission from "../model/Submission.js";
import { assertStudentCanAccessExam } from "../services/examEligibility.service.js";
import { AppError } from "../utils/AppError.js";

function sendError(res, error, fallback) {
  const statusCode = error.statusCode || 500;
  return res.status(statusCode).json({
    error: statusCode < 500 ? error.message : fallback,
  });
}

async function assertExamDesignAccess(req, design) {
  if (req.sebExamLaunch) {
    if (!design.examId || String(design.examId) !== String(req.sebExamLaunch.examId)) {
      throw new AppError("This design is not associated with your active Safe Exam Browser exam.", 403);
    }
    return;
  }
  if (!design.examId && !design.questionId) return;
  if (!design.examId || !design.questionId) {
    throw new AppError("This design has an incomplete exam association.", 403);
  }
  if (
    !mongoose.isValidObjectId(design.examId) ||
    !mongoose.isValidObjectId(design.questionId)
  ) {
    throw new AppError("This design has an invalid exam association.", 403);
  }

  const exam = await Exam.findById(design.examId);
  const question = exam?.questions?.id(String(design.questionId));
  if (!exam || !question || question.type !== "design_lab") {
    throw new AppError("This design is not associated with an available design question.", 403);
  }

  await assertStudentCanAccessExam(req.user, exam);
  const activeAttempt = await Submission.exists({
    examId: design.examId,
    studentId: req.user._id,
    status: "in-progress",
    sessionEndsAt: { $gt: new Date() },
  });
  if (!activeAttempt) {
    throw new AppError("An active exam attempt is required to access this design.", 403);
  }
}

async function validateExamDesignContext(req) {
  if (req.sebExamLaunch) {
    const examId = req.sebExamLaunch.examId;
    let questionId = req.body?.questionId;
    const exam = await Exam.findById(examId);
    if (!exam) throw new AppError("Exam not found.", 404);
    if (questionId) {
      const question = exam.questions?.id(String(questionId));
      if (!question || question.type !== "design_lab") {
        throw new AppError("This design is not associated with an available design question.", 403);
      }
    } else {
      const designQuestion = exam.questions?.find((q) => q.type === "design_lab");
      if (designQuestion) questionId = designQuestion._id;
    }
    return { examId, questionId };
  }
  const { examId, questionId } = req.body;
  if (!examId && !questionId) return null;
  if (!examId || !questionId) {
    throw new AppError("Both examId and questionId are required for an exam design.", 400);
  }
  if (!mongoose.isValidObjectId(examId) || !mongoose.isValidObjectId(questionId)) {
    throw new AppError("Valid examId and questionId values are required.", 400);
  }

  const designContext = { examId, questionId };
  await assertExamDesignAccess(req, designContext);
  return designContext;
}

// CREATE DESIGN
export const createDesign = async (req, res) => {
  try {
    const examContext = await validateExamDesignContext(req);
    const { name, canvas_json, width, height } = req.body;
    
    const design = new Design({
      userId: req.user._id,
      ...examContext,
      name: name || "Untitled Design",
      canvas_json: canvas_json || "{}",
      width: width || 1080,
      height: height || 1080,
      pages: [{ title: "Page 1", canvas_json: canvas_json || "{}", sort_order: 0 }]
    });
    
    await design.save();
    res.status(201).json(design);
  } catch (error) {
    console.error("Create Design Error:", error);
    sendError(res, error, "Failed to create design");
  }
};

// GET ALL DESIGNS
export const getDesigns = async (req, res) => {
  try {
    const filter = { userId: req.user._id };
    if (req.sebExamLaunch) {
      filter.examId = req.sebExamLaunch.examId;
    } else if (req.query?.examId) {
      filter.examId = req.query.examId;
    }
    const designs = await Design.find(filter).sort({ createdAt: -1 });
    res.status(200).json(designs);
  } catch (error) {
    console.error("Get Designs Error:", error);
    res.status(500).json({ error: "Failed to get designs" });
  }
};

// GET DESIGN BY ID (with pages)
export const getDesignById = async (req, res) => {
  try {
    const design = await Design.findOne({ _id: req.params.id, userId: req.user._id });
    if (!design) return res.status(404).json({ error: "Not found" });
    await assertExamDesignAccess(req, design);
    res.status(200).json(design);
  } catch (error) {
    sendError(res, error, "Failed to load design");
  }
};

// UPDATE DESIGN
export const updateDesign = async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = {};
    for (const field of ["name", "canvas_json", "width", "height", "thumbnail_url"]) {
      if (Object.hasOwn(req.body, field)) updateData[field] = req.body[field];
    }
    const existing = await Design.findOne({ _id: id, userId: req.user._id });
    if (!existing) return res.status(404).json({ error: "Design not found" });
    await assertExamDesignAccess(req, existing);
    const design = await Design.findOneAndUpdate(
      { _id: id, userId: req.user._id },
      { $set: updateData },
      { returnDocument: "after", runValidators: true },
    );
    if (!design) return res.status(404).json({ error: "Design not found" });
    
    res.status(200).json(design);
  } catch (error) {
    sendError(res, error, "Failed to update design");
  }
};

// DELETE DESIGN
export const deleteDesign = async (req, res) => {
  try {
    const design = await Design.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!design) return res.status(404).json({ error: "Design not found" });
    await assertExamDesignAccess(req, design);
    await Design.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id,
    });
    await design.deleteOne();
    res.status(200).json({ ok: true });
  } catch (error) {
    sendError(res, error, "Failed to delete design");
  }
};

// GET TEMPLATES (Mock)
export const getTemplates = async (req, res) => {
  try {
    if (req.sebExamLaunch) {
      const exam = await Exam.findById(req.sebExamLaunch.examId);
      const templates = [];
      exam?.questions?.forEach((q) => {
        if (q.type === "design_lab" && Array.isArray(q.designTemplates)) {
          templates.push(...q.designTemplates);
        }
      });
      return res.status(200).json(templates);
    }
    res.status(200).json([]);
  } catch (error) {
    res.status(500).json({ error: "Failed to get templates" });
  }
};

// POST PAGE
export const addPage = async (req, res) => {
  try {
    const { id } = req.params;
    const design = await Design.findOne({ _id: id, userId: req.user._id });
    if (!design) return res.status(404).json({ error: "Not found" });
    await assertExamDesignAccess(req, design);
    
    const sort_order = req.body.after_sort_order !== undefined ? req.body.after_sort_order + 1 : design.pages.length;
    design.pages.push({ title: `Page ${design.pages.length + 1}`, canvas_json: "{}", sort_order });
    
    await design.save();
    res.status(201).json(design.pages[design.pages.length - 1]);
  } catch (error) {
    sendError(res, error, "Failed to add design page");
  }
};

// PUT PAGE
export const updatePage = async (req, res) => {
  try {
    const { pageId } = req.params;
    const design = await Design.findOne({
      userId: req.user._id,
      "pages._id": pageId,
    });
    if (!design) return res.status(404).json({ error: "Not found" });
    await assertExamDesignAccess(req, design);
    
    const page = design.pages.id(pageId);
    if (req.body.canvas_json) page.canvas_json = req.body.canvas_json;
    if (req.body.title) page.title = req.body.title;
    
    await design.save();
    res.status(200).json(page);
  } catch (error) {
    sendError(res, error, "Failed to update design page");
  }
};

// DUPLICATE PAGE
export const duplicatePage = async (req, res) => {
  try {
    const { pageId } = req.params;
    const design = await Design.findOne({
      userId: req.user._id,
      "pages._id": pageId,
    });
    if (!design) return res.status(404).json({ error: "Not found" });
    await assertExamDesignAccess(req, design);
    
    const page = design.pages.id(pageId);
    design.pages.push({ 
      title: `${page.title} (Copy)`, 
      canvas_json: page.canvas_json, 
      sort_order: page.sort_order + 1 
    });
    
    await design.save();
    res.status(201).json(design.pages[design.pages.length - 1]);
  } catch (error) {
    sendError(res, error, "Failed to duplicate design page");
  }
};

// DELETE PAGE
export const deletePage = async (req, res) => {
  try {
    const { pageId } = req.params;
    const design = await Design.findOne({
      userId: req.user._id,
      "pages._id": pageId,
    });
    if (!design) return res.status(404).json({ error: "Not found" });
    await assertExamDesignAccess(req, design);
    
    design.pages.pull(pageId);
    await design.save();
    res.status(200).json({ ok: true });
  } catch (error) {
    sendError(res, error, "Failed to delete design page");
  }
};
