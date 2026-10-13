import { describe, expect, it, vi } from "vitest";
import { normalizeStudentExamAnswers } from "../services/examAnswerValidation.service.js";

const questionId = "507f1f77bcf86cd799439012";
const question = { _id: questionId, type: "multi_select" };
const exam = {
  questions: {
    id: vi.fn((id) => (String(id) === questionId ? question : null)),
  },
};

describe("student exam answer validation", () => {
  it("uses the exam's question type rather than trusting client answer metadata", () => {
    expect(normalizeStudentExamAnswers(exam, [{
      questionId,
      type: "multi_select",
      answer: ["A", "B"],
    }])).toEqual([{
      questionId,
      type: "multi_select",
      answer: ["A", "B"],
      codeOutput: "",
    }]);
  });

  it("rejects unknown questions, type mismatches, and duplicate question answers", () => {
    expect(() => normalizeStudentExamAnswers(exam, [{
      questionId: "507f1f77bcf86cd799439013",
      answer: "outside",
    }])).toThrow(/outside this exam/);
    expect(() => normalizeStudentExamAnswers(exam, [{
      questionId,
      type: "essay",
      answer: "tampered",
    }])).toThrow(/does not match/);
    expect(() => normalizeStudentExamAnswers(exam, [
      { questionId, answer: ["A"] },
      { questionId, answer: ["B"] },
    ])).toThrow(/more than once/);
  });

  it("rejects invalid or excessively large code output", () => {
    expect(() => normalizeStudentExamAnswers(exam, [{
      questionId,
      answer: [],
      codeOutput: {},
    }])).toThrow(/Code output is invalid/);
    expect(() => normalizeStudentExamAnswers(exam, [{
      questionId,
      answer: [],
      codeOutput: "x".repeat(200_001),
    }])).toThrow(/Code output is invalid/);
  });
});
