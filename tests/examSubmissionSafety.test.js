import { describe, expect, it, vi } from "vitest";
import { sanitizeMongo, sanitizeXSS } from "../utils/sinitize.js";
import { autoGradeSubmission } from "../services/grading.service.js";
import { normalizeStudentExamAnswers } from "../services/examAnswerValidation.service.js";
import Submission from "../model/Submission.js";

const questionId = "507f1f77bcf86cd799439012";

describe("exam submission safety", () => {
  it("accepts the existing labhtml question type in persisted answers", () => {
    expect(Submission.schema.path("answers").schema.path("type").enumValues).toContain("labhtml");
  });

  it("preserves submitted HTML source while sanitizing other request strings", () => {
    const source = "<!DOCTYPE html>\n<html><body><script>source()</script></body></html>";
    const request = {
      path: `/api/exams/student/507f1f77bcf86cd799439013/submit`,
      body: {
        answers: [
          { questionId, type: "labhtml", answer: source },
          { questionId: "507f1f77bcf86cd799439015", type: "essay", answer: source },
        ],
        comment: source,
      },
    };

    sanitizeXSS(request, {}, () => {});

    expect(request.body.answers[0].answer).toBe(source);
    expect(request.body.answers[1].answer).not.toBe(source);
    expect(request.body.answers[1].answer).not.toContain("<script>");
    expect(request.body.comment).not.toBe(source);
  });

  it("preserves filename-keyed HTML, CSS, and JavaScript through sanitizing, normalization, and Mongo casting", () => {
    const questionIdForLab = "507f1f77bcf86cd799439016";
    const sourceFiles = {
      "index.html": "<!doctype html><h1>Somali</h1>",
      "main.css": "body { background: red; }",
      "script.js": "document.title = 'Somali';",
    };
    const request = {
      path: "/api/exams/student/507f1f77bcf86cd799439013/submit",
      body: {
        answers: [{
          questionId: questionIdForLab,
          type: "lab",
          answer: { langId: "css", code: sourceFiles["main.css"], codes: sourceFiles },
        }],
      },
    };

    sanitizeMongo(request, {}, () => {});
    sanitizeXSS(request, {}, () => {});

    const exam = {
      questions: {
        id: (id) => String(id) === questionIdForLab
          ? { _id: questionIdForLab, type: "lab" }
          : null,
      },
    };
    const [normalized] = normalizeStudentExamAnswers(exam, request.body.answers);
    const submission = new Submission({
      examId: "507f1f77bcf86cd799439017",
      studentId: "507f1f77bcf86cd799439018",
      sessionEndsAt: new Date(Date.now() + 60_000),
      answers: [normalized],
    });
    const persistedAnswer = Submission.hydrate(submission.toObject()).answers[0].answer;

    expect(persistedAnswer.codes).toEqual(sourceFiles);
    expect(persistedAnswer.code).toBe(sourceFiles["main.css"]);
  });

  it("preserves legacy HTML-only and CSS-only answer structures", () => {
    const htmlQuestionId = "507f1f77bcf86cd799439019";
    const cssQuestionId = "507f1f77bcf86cd799439020";
    const answers = [
      { questionId: htmlQuestionId, type: "labhtml", answer: "<h1>Old answer</h1>" },
      { questionId: cssQuestionId, type: "lab", answer: { langId: "css", code: "h1 { color: red; }" } },
    ];
    const request = {
      path: "/api/exams/student/507f1f77bcf86cd799439013/autosave",
      body: { answers },
    };
    sanitizeMongo(request, {}, () => {});
    sanitizeXSS(request, {}, () => {});

    const exam = {
      questions: {
        id: (id) => {
          if (String(id) === htmlQuestionId) return { _id: htmlQuestionId, type: "labhtml" };
          if (String(id) === cssQuestionId) return { _id: cssQuestionId, type: "lab" };
          return null;
        },
      },
    };
    expect(normalizeStudentExamAnswers(exam, request.body.answers).map((answer) => answer.answer))
      .toEqual(["<h1>Old answer</h1>", { langId: "css", code: "h1 { color: red; }" }]);
  });

  it("keeps the immutable design snapshot through auto-grading", () => {
    const snapshot = {
      designId: "507f1f77bcf86cd799439014",
      pages: [{ canvas_json: '{"objects":[]}' }],
      capturedAt: new Date(),
    };
    const exam = {
      questions: {
        id: (id) => String(id) === questionId
          ? { _id: questionId, type: "design_lab", marks: 5 }
          : null,
      },
    };

    const result = autoGradeSubmission(exam, [{
      questionId,
      type: "design_lab",
      answer: { designId: snapshot.designId },
      designSnapshot: snapshot,
    }]);

    expect(result.processedAnswers[0].designSnapshot).toEqual(snapshot);
    expect(result.status).toBe("manual-review");
  });
});
