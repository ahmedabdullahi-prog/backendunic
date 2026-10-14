import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  find,
  findOne,
  findOneAndUpdate,
  findOneAndDelete,
  findExamById,
  submissionExists,
} = vi.hoisted(() => ({
  find: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findOneAndDelete: vi.fn(),
  findExamById: vi.fn(),
  submissionExists: vi.fn(),
}));

vi.mock("../model/Design.model.js", () => ({
  default: { find, findOne, findOneAndUpdate, findOneAndDelete },
}));
vi.mock("../model/Exam.js", () => ({
  default: { findById: findExamById },
}));
vi.mock("../model/Submission.js", () => ({
  default: { exists: submissionExists },
}));
vi.mock("../services/examEligibility.service.js", () => ({
  assertStudentCanAccessExam: vi.fn(),
}));

const {
  getDesigns,
  getDesignById,
  updateDesign,
  deleteDesign,
  updatePage,
} = await import("../controller/DesignController.js");

const user = { _id: "owner-1" };

function invoke(handler, { params = {}, body = {} } = {}) {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(bodyValue) {
        resolve({ statusCode: this.statusCode, body: bodyValue });
      },
    };
    Promise.resolve(handler({ params, body, user }, response)).catch(reject);
  });
}

describe("design ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findOne.mockResolvedValue(null);
  });

  it("lists only the authenticated user's designs", async () => {
    const designs = [{ id: "design-1", userId: user._id }];
    const sort = vi.fn().mockResolvedValue(designs);
    find.mockReturnValue({ sort });

    const result = await invoke(getDesigns);

    expect(find).toHaveBeenCalledWith({ userId: user._id });
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(result.body).toEqual(designs);
  });

  it("does not return another user's design", async () => {
    findOne.mockResolvedValue(null);

    const result = await invoke(getDesignById, { params: { id: "design-2" } });

    expect(findOne).toHaveBeenCalledWith({ _id: "design-2", userId: user._id });
    expect(result.statusCode).toBe(404);
  });

  it("rejects an exam design when its question is not a design question", async () => {
    findOne.mockResolvedValue({
      examId: "aaaaaaaaaaaaaaaaaaaaaaaa",
      questionId: "bbbbbbbbbbbbbbbbbbbbbbbb",
    });
    findExamById.mockResolvedValue({
      questions: { id: () => ({ type: "essay" }) },
    });

    const result = await invoke(getDesignById, { params: { id: "design-1" } });

    expect(result.statusCode).toBe(403);
    expect(submissionExists).not.toHaveBeenCalled();
  });

  it("loads an exam design only for the owner's live attempt and matching question", async () => {
    const design = {
      id: "design-1",
      examId: "aaaaaaaaaaaaaaaaaaaaaaaa",
      questionId: "bbbbbbbbbbbbbbbbbbbbbbbb",
    };
    findOne.mockResolvedValue(design);
    findExamById.mockResolvedValue({
      questions: { id: () => ({ type: "design_lab" }) },
    });
    submissionExists.mockResolvedValue(true);

    const result = await invoke(getDesignById, { params: { id: "design-1" } });

    expect(submissionExists).toHaveBeenCalledWith(expect.objectContaining({
      examId: design.examId,
      studentId: user._id,
      status: "in-progress",
      sessionEndsAt: { $gt: expect.any(Date) },
    }));
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe(design);
  });

  it("scopes updates to the owner and allows only editable design fields", async () => {
    findOne.mockResolvedValue({ id: "design-1" });
    findOneAndUpdate.mockResolvedValue({ id: "design-1" });

    await invoke(updateDesign, {
      params: { id: "design-1" },
      body: {
        name: "Saved",
        width: 1080,
        height: 1080,
        userId: "attacker",
        pages: [{ canvas_json: "replaced" }],
      },
    });

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: "design-1", userId: user._id },
      { $set: { name: "Saved", width: 1080, height: 1080 } },
      { returnDocument: "after", runValidators: true },
    );
  });

  it("returns saved canvas JSON on a subsequent owner-scoped design load", async () => {
    const canvasJson = JSON.stringify({
      objects: [{ type: "rect", left: 24, top: 30, width: 120, height: 80 }],
    });
    const savedDesign = {
      id: "design-1",
      userId: user._id,
      canvas_json: canvasJson,
      pages: [{ id: "page-1", canvas_json: canvasJson }],
    };
    findOne
      .mockResolvedValueOnce({ id: "design-1" })
      .mockResolvedValueOnce(savedDesign);
    findOneAndUpdate.mockResolvedValue(savedDesign);

    const saved = await invoke(updateDesign, {
      params: { id: "design-1" },
      body: { canvas_json: canvasJson, width: 1080, height: 1080 },
    });
    const restored = await invoke(getDesignById, {
      params: { id: "design-1" },
    });

    expect(saved.statusCode).toBe(200);
    expect(restored.statusCode).toBe(200);
    expect(restored.body.canvas_json).toBe(canvasJson);
    expect(restored.body.pages[0].canvas_json).toBe(canvasJson);
  });

  it("scopes page mutations to a page inside the authenticated user's design", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const design = {
      pages: {
        id: vi.fn(() => ({ canvas_json: "{}", title: "Page 1" })),
      },
      save,
    };
    findOne.mockResolvedValue(design);

    const result = await invoke(updatePage, {
      params: { pageId: "page-1" },
      body: { canvas_json: '{"objects":[]}' },
    });

    expect(findOne).toHaveBeenCalledWith({
      userId: user._id,
      "pages._id": "page-1",
    });
    expect(save).toHaveBeenCalledOnce();
    expect(result.statusCode).toBe(200);
  });

  it("deletes only the authenticated user's design", async () => {
    findOne.mockResolvedValue(null);

    const result = await invoke(deleteDesign, { params: { id: "design-2" } });

    expect(findOneAndDelete).not.toHaveBeenCalled();
    expect(result.statusCode).toBe(404);
  });
});
