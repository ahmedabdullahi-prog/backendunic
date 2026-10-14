import { beforeEach, describe, expect, it, vi } from "vitest";

const findOne = vi.hoisted(() => vi.fn());
vi.mock("../model/Design.model.js", () => ({ default: { findOne } }));

import { attachDesignSnapshots } from "../services/examDesignSnapshot.service.js";
import Submission from "../model/Submission.js";

const examId = "507f1f77bcf86cd799439012";
const studentId = "507f1f77bcf86cd799439013";
const questionId = "507f1f77bcf86cd799439014";
const designId = "507f1f77bcf86cd799439015";

describe("submitted Design Lab snapshots", () => {
  beforeEach(() => findOne.mockReset());

  it("captures the persisted design only for its student, exam, and question", async () => {
    const posterPage = {
      version: "6.0.0",
      objects: [
        { type: "textbox", text: "Somali title", fontSize: 48 },
        { type: "image", src: "https://res.cloudinary.com/example/image/upload/poster.png" },
        { type: "rect", fill: "#ff0000" },
      ],
    };
    findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: designId,
        name: "Poster",
        width: 900,
        height: 700,
        pages: [
          { _id: "page-id", title: "Cover", canvas_json: JSON.stringify(posterPage) },
          { _id: "page-id-2", title: "Details", canvas_json: { objects: [{ type: "textbox", text: "Details" }] } },
        ],
      }),
    });
    const answers = [{
      questionId,
      type: "design_lab",
      answer: { designId },
    }];

    const [answer] = await attachDesignSnapshots({ _id: examId }, studentId, answers);

    expect(findOne).toHaveBeenCalledWith({
      _id: designId,
      userId: studentId,
      examId,
      questionId,
    });
    expect(answer.designSnapshot).toMatchObject({
      designId,
      name: "Poster",
      width: 900,
      height: 700,
      pages: [
        { title: "Cover", canvas_json: JSON.stringify(posterPage) },
        { title: "Details", canvas_json: JSON.stringify({ objects: [{ type: "textbox", text: "Details" }] }) },
      ],
    });
    expect(answers[0].designSnapshot).toBeUndefined();
  });

  it("casts and serializes the snapshot in the submission answer schema", () => {
    const snapshot = {
      designId,
      name: "Poster",
      width: 900,
      height: 700,
      pages: [{ id: "page-1", title: "Cover", canvas_json: '{"objects":[]}', sort_order: 0 }],
      capturedAt: new Date("2026-10-14T06:00:00.000Z"),
    };
    const submission = new Submission({
      examId,
      studentId,
      sessionEndsAt: new Date("2026-10-14T07:00:00.000Z"),
      answers: [{ questionId, type: "design_lab", answer: { designId }, designSnapshot: snapshot }],
    });
    const restored = Submission.hydrate(submission.toObject()).answers[0].designSnapshot;

    expect(restored).toEqual(snapshot);
    expect(submission.validateSync()).toBeUndefined();
  });

  it("leaves missing design references as a safe fallback", async () => {
    const result = await attachDesignSnapshots({ _id: examId }, studentId, [{
      questionId,
      type: "design_lab",
      answer: {},
    }]);
    expect(result[0].designSnapshot).toBeUndefined();
  });

  it("rejects malformed design references instead of silently submitting without a snapshot", async () => {
    const answers = [{ questionId, type: "design_lab", answer: { designId: "not-an-id" } }];

    expect(findOne).not.toHaveBeenCalled();
    await expect(attachDesignSnapshots({ _id: examId }, studentId, answers))
      .rejects.toThrow(/reference is invalid/);
  });

  it("rejects malformed saved canvas data rather than persisting a broken snapshot", async () => {
    findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: designId,
        pages: [{ title: "Poster", canvas_json: "not valid canvas json" }],
      }),
    });
    await expect(attachDesignSnapshots({ _id: examId }, studentId, [{
      questionId,
      type: "design_lab",
      answer: { designId },
    }])).rejects.toThrow(/page 1 is invalid/);
  });
});
