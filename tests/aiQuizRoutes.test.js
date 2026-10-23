import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createQuiz: vi.fn(),
  findQuiz: vi.fn(),
  selectSolutions: vi.fn(),
}));

vi.mock("../model/GeneratedQuiz.js", () => ({
  default: {
    create: mocks.createQuiz,
    findOne: mocks.findQuiz,
  },
}));
vi.mock("../middleware/AuthMiddleware.js", () => ({
  protect: (_req, _res, next) => next(),
}));

import aiRoutes from "../routes/Ai.js";

const generatedQuestions = Array.from({ length: 5 }, (_, index) => ({
  question: `Question ${index + 1}`,
  options: ["A", "B", "C", "D"],
  correctIndex: index % 4,
  explanation: `Explanation ${index + 1}`,
}));

const routeHandler = (path) => {
  const route = aiRoutes.stack.find((layer) => layer.route?.path === path && layer.route.methods.post);
  return route.route.stack.at(-1).handle;
};

const response = () => ({
  statusCode: 200,
  headers: {},
  writes: [],
  headersSent: false,
  status(code) { this.statusCode = code; return this; },
  json(payload) { this.payload = payload; return this; },
  setHeader(name, value) { this.headers[name] = value; return this; },
  flushHeaders() { this.headersSent = true; },
  on() { return this; },
  once(_event, callback) { callback(); return this; },
  write(chunk) { this.writes.push(Buffer.from(chunk).toString()); return true; },
  end() { this.ended = true; },
});

describe("AI quiz routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("GEMINI_API_KEY", "test-key");
  });

  it("stores the generated answer key privately and omits it from the generation response", async () => {
    const storedQuiz = {
      _id: { toString: () => "507f1f77bcf86cd799439011" },
    };
    mocks.createQuiz.mockResolvedValue(storedQuiz);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify(generatedQuestions) }] } }],
      }),
    }));

    const res = response();
    await routeHandler("/quiz/generate")({
      body: { sourceContent: "Lecture notes explaining five important binary search ideas.", course: "CS 101" },
      user: { _id: { toString: () => "507f1f77bcf86cd799439012" } },
    }, res);

    expect(res.statusCode).toBe(201);
    expect(mocks.createQuiz).toHaveBeenCalledWith(expect.objectContaining({
      userId: "507f1f77bcf86cd799439012",
      solutions: generatedQuestions.map(({ correctIndex, explanation }) => ({ correctIndex, explanation })),
    }));
    expect(res.payload.questions).toHaveLength(5);
    expect(JSON.stringify(res.payload)).not.toMatch(/correctIndex|explanation/);
  });

  it("grades only the authenticated owner's quiz and returns three points per correct answer", async () => {
    const questions = generatedQuestions.map(({ question, options }) => ({ toObject: () => ({ question, options }) }));
    const solutions = generatedQuestions.map(({ correctIndex, explanation }) => ({
      toObject: () => ({ correctIndex, explanation }),
    }));
    mocks.findQuiz.mockReturnValue({ select: mocks.selectSolutions });
    mocks.selectSolutions.mockResolvedValue({
      questions,
      solutions,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const userId = "507f1f77bcf86cd799439012";
    const res = response();
    await routeHandler("/quiz/grade")({
      body: { quizId: "507f1f77bcf86cd799439011", answers: { 0: 0 } },
      user: { _id: userId },
    }, res);

    expect(mocks.findQuiz).toHaveBeenCalledWith({
      _id: "507f1f77bcf86cd799439011",
      userId,
    });
    expect(mocks.selectSolutions).toHaveBeenCalledWith("+solutions");
    expect(res.payload).toMatchObject({
      score: 3,
      totalPoints: 15,
      pointsPerQuestion: 3,
    });
    expect(res.payload.results[0]).toMatchObject({ correctIndex: 0, pointsAwarded: 3 });
  });

  it("streams authenticated chat chunks without changing the JSON chat contract", async () => {
    const geminiChunk = `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text: "The answer " }] } }],
    })}\n\n`;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      body: (async function* stream() {
        yield new TextEncoder().encode(geminiChunk);
      })(),
    }));

    const res = response();
    await routeHandler("/chat/stream")({
      body: {
        messages: [{ role: "user", content: "Explain binary search." }],
        systemPrompt: "Use the supplied page.",
      },
      user: { _id: { toString: () => "507f1f77bcf86cd799439013" } },
    }, res);

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining(":streamGenerateContent?alt=sse&key=test-key"),
      expect.objectContaining({ method: "POST" })
    );
    expect(res.headers["Content-Type"]).toBe("text/event-stream; charset=utf-8");
    expect(res.writes.join("")).toContain("The answer");
    expect(res.ended).toBe(true);
  });
});
