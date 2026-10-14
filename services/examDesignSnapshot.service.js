import mongoose from "mongoose";
import Design from "../model/Design.model.js";
import { AppError } from "../utils/AppError.js";

function snapshotCanvasJson(value, pageNumber) {
  const canvasJson = typeof value === "string"
    ? value
    : value && typeof value === "object"
      ? JSON.stringify(value)
      : "{}";

  try {
    const parsed = JSON.parse(canvasJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Canvas data must be a JSON object.");
    }
  } catch {
    throw new AppError(
      `Saved Design Lab page ${pageNumber} is invalid. Reopen the design, save it again, and retry submission.`,
      409,
    );
  }

  return canvasJson;
}

export async function attachDesignSnapshots(exam, studentId, answers) {
  return Promise.all(answers.map(async (answer) => {
    if (answer.type !== "design_lab") return answer;

    const answerValue = answer.answer;
    const designId = typeof answerValue === "string"
      ? answerValue
      : answerValue?.designId;
    if (!designId) return answer;
    if (!mongoose.isValidObjectId(designId)) {
      throw new AppError("The Design Lab reference is invalid. Reopen the design and try submitting again.", 409);
    }

    const design = await Design.findOne({
      _id: designId,
      userId: studentId,
      examId: exam._id,
      questionId: answer.questionId,
    }).lean();
    if (!design) {
      throw new AppError("The saved Design Lab could not be found for this exam question. Reopen it and try submitting again.", 409);
    }

    const pages = Array.isArray(design.pages)
      ? design.pages.map((page, index) => ({
        id: String(page._id ?? page.id ?? index),
        title: page.title || `Page ${index + 1}`,
        canvas_json: snapshotCanvasJson(page.canvas_json, index + 1),
        sort_order: Number(page.sort_order) || index,
      }))
      : [];
    if (pages.length === 0 && design.canvas_json !== undefined) {
      pages.push({
        id: "page-1",
        title: "Page 1",
        canvas_json: snapshotCanvasJson(design.canvas_json, 1),
        sort_order: 0,
      });
    }

    return {
      ...answer,
      designSnapshot: {
        designId: String(design._id),
        name: design.name || "Untitled Design",
        width: Number(design.width) || 1080,
        height: Number(design.height) || 1080,
        pages,
        capturedAt: new Date(),
      },
    };
  }));
}
