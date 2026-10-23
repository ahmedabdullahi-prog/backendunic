import { describe, expect, it } from "vitest";
import {
  gradeGeneratedQuiz,
  parseGeneratedQuiz,
  validateQuizSource,
} from "../services/generatedQuiz.service.js";

const generatedQuestions = Array.from({ length: 5 }, (_, index) => ({
  question: `Question ${index + 1}`,
  options: ["A", "B", "C", "D"],
  correctIndex: index % 4,
  explanation: `Explanation ${index + 1}`,
}));

describe("generated quiz service", () => {
  it("requires real source material within the accepted size", () => {
    expect(() => validateQuizSource("too short")).toThrow(/between 30 and 12000/i);
    expect(validateQuizSource("  ".padEnd(32, "source "))).toContain("source");
  });

  it("accepts only five complete questions with four distinct choices", () => {
    const parsed = parseGeneratedQuiz(`\`\`\`json\n${JSON.stringify(generatedQuestions)}\n\`\`\``);
    expect(parsed).toHaveLength(5);
    expect(parsed[0]).toMatchObject({
      question: "Question 1",
      correctIndex: 0,
      explanation: "Explanation 1",
    });

    const invalid = generatedQuestions.map((question) => ({ ...question, options: ["same", "same", "C", "D"] }));
    expect(parseGeneratedQuiz(JSON.stringify(invalid))).toEqual([]);
    expect(parseGeneratedQuiz(JSON.stringify(generatedQuestions.slice(0, 4)))).toEqual([]);
  });

  it("grades on the server at exactly three points per correct question", () => {
    const answers = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 0 };
    const result = gradeGeneratedQuiz(generatedQuestions, answers);

    expect(result).toMatchObject({
      score: 15,
      totalPoints: 15,
      pointsPerQuestion: 3,
    });
    expect(result.results.every((question) => question.pointsAwarded === 3)).toBe(true);

    const partial = gradeGeneratedQuiz(generatedQuestions, { 0: 0, 1: 0 });
    expect(partial.score).toBe(3);
    expect(partial.totalPoints).toBe(15);
    expect(partial.results[2]).toMatchObject({
      selectedIndex: null,
      pointsAwarded: 0,
      correctIndex: 2,
    });
  });

  it("rejects invalid and unknown submitted choices", () => {
    expect(() => gradeGeneratedQuiz(generatedQuestions, { 0: 8 })).toThrow(/invalid/i);
    expect(() => gradeGeneratedQuiz(generatedQuestions, { 5: 0 })).toThrow(/unknown question/i);
  });
});
