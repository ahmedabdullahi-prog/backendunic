import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  find,
  findOne,
  findOneAndUpdate,
  findExamById,
  submissionExists,
} = vi.hoisted(() => ({
  find: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findExamById: vi.fn(),
  submissionExists: vi.fn(),
}));

vi.mock("../model/Design.model.js", () => ({
  default: { find, findOne, findOneAndUpdate },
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
  getTemplates,
} = await import("../controller/DesignController.js");

const user = { _id: "student-1", role: "student" };

function invoke(handler, { params = {}, body = {}, sebExamLaunch = null, query = {} } = {}) {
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
    Promise.resolve(handler({ params, body, query, user, sebExamLaunch }, response)).catch(reject);
  });
}

describe("verified SEB design session authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("filters designs by the bound exam in a verified SEB session", async () => {
    const designs = [{ id: "design-seb-1", userId: user._id, examId: "exam-seb-100" }];
    const sort = vi.fn().mockResolvedValue(designs);
    find.mockReturnValue({ sort });

    const result = await invoke(getDesigns, {
      sebExamLaunch: { examId: "exam-seb-100" },
    });

    expect(find).toHaveBeenCalledWith({ userId: user._id, examId: "exam-seb-100" });
    expect(result.body).toEqual(designs);
  });

  it("rejects accessing a design from another exam during a verified SEB session", async () => {
    findOne.mockResolvedValue({
      id: "design-other",
      userId: user._id,
      examId: "exam-different",
    });

    const result = await invoke(getDesignById, {
      params: { id: "design-other" },
      sebExamLaunch: { examId: "exam-seb-100" },
    });

    expect(result.statusCode).toBe(403);
    expect(result.body.error).toContain("Safe Exam Browser");
  });

  it("permits access to a design belonging to the active SEB exam", async () => {
    findOne.mockResolvedValue({
      id: "design-seb-1",
      userId: user._id,
      examId: "exam-seb-100",
    });

    const result = await invoke(getDesignById, {
      params: { id: "design-seb-1" },
      sebExamLaunch: { examId: "exam-seb-100" },
    });

    expect(result.statusCode).toBe(200);
    expect(result.body.id).toBe("design-seb-1");
  });

  it("returns exam design templates for a verified SEB session", async () => {
    findExamById.mockResolvedValue({
      questions: [
        {
          _id: "q-1",
          type: "design_lab",
          designTemplates: [{ id: "tmpl-1", name: "Poster Template" }],
        },
      ],
    });

    const result = await invoke(getTemplates, {
      sebExamLaunch: { examId: "exam-seb-100" },
    });

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual([{ id: "tmpl-1", name: "Poster Template" }]);
  });
});
