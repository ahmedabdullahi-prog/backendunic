// routes/ai.js — Uniso E-Library AI proxy
// Server-side Gemini calls so the API key is never exposed to the browser.
// Requires: GEMINI_API_KEY in your .env

import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import GeneratedQuiz from "../model/GeneratedQuiz.js";
import {
  gradeGeneratedQuiz,
  parseGeneratedQuiz,
  validateQuizSource,
} from "../services/generatedQuiz.service.js";

const Airoutes = express.Router();

const GEMINI_MODEL = "gemini-2.5-flash"; // Fast + generous free tier
const GEMINI_URL   = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

// ── Rate limiter (in-memory) ──────────────────────────────────────────────────
const rateMap = new Map();
const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS   = 20; // per user per minute

const rateLimit = (userId) => {
  const now  = Date.now();
  const entry = rateMap.get(userId) ?? { count: 0, reset: now + RATE_WINDOW_MS };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + RATE_WINDOW_MS; }
  entry.count++;
  rateMap.set(userId, entry);
  return entry.count > MAX_REQUESTS;
};

const createGeminiBody = (messages, systemPrompt) => ({
  system_instruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
  contents: messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }],
  })),
  generationConfig: {
    temperature: 0.4,
    maxOutputTokens: 1500,
    topP: 0.9,
  },
  safetySettings: [
    { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
    { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
    { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
    { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
  ],
});

// POST /api/ai/chat
Airoutes.post("/chat", protect, async (req, res) => {
  try {
    const { messages = [], systemPrompt = "" } = req.body;
    const userId = req.user._id.toString();

    if (rateLimit(userId)) {
      return res.status(429).json({ message: "Too many requests. Please wait a moment." });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ message: "AI service not configured. Contact the administrator." });
    }

    if (!Array.isArray(messages) || messages.some((message) =>
      !message || !["user", "assistant"].includes(message.role) || typeof message.content !== "string"
    )) {
      return res.status(400).json({ message: "A valid chat history is required." });
    }

    const geminiRes = await fetch(`${GEMINI_URL}?key=${process.env.GEMINI_API_KEY}`, {
      method:  "POST",
      signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify(createGeminiBody(messages, systemPrompt)),
    });

    const data = await geminiRes.json();

    if (!geminiRes.ok) {
      console.error("[AI] Gemini error:", data);
      return res.status(geminiRes.status).json({ message: data?.error?.message ?? "AI service error" });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "No response generated.";
    res.json({ reply });
  } catch (err) {
    console.error("[AI] Chat error:", err);
    res.status(500).json({ message: "AI service temporarily unavailable." });
  }
});

Airoutes.post("/chat/stream", protect, async (req, res) => {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60_000);

  try {
    const { messages = [], systemPrompt = "" } = req.body ?? {};
    const userId = req.user._id.toString();

    if (rateLimit(userId)) {
      return res.status(429).json({ message: "Too many requests. Please wait a moment." });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ message: "AI service not configured. Contact the administrator." });
    }
    if (!Array.isArray(messages) || messages.length === 0 || messages.some((message) =>
      !message || !["user", "assistant"].includes(message.role) || typeof message.content !== "string"
    )) {
      return res.status(400).json({ message: "A valid chat history is required." });
    }

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?alt=sse&key=${process.env.GEMINI_API_KEY}`,
      {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createGeminiBody(messages, systemPrompt)),
      }
    );

    if (!geminiRes.ok) {
      const data = await geminiRes.json();
      console.error("[AI] Gemini streaming error:", data);
      return res.status(geminiRes.status).json({ message: data?.error?.message ?? "AI service error" });
    }
    if (!geminiRes.body) {
      return res.status(502).json({ message: "AI service returned no response stream." });
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    res.on("close", () => controller.abort());

    for await (const chunk of geminiRes.body) {
      if (controller.signal.aborted) break;
      if (!res.write(chunk)) {
        await new Promise((resolve) => {
          const resume = () => {
            res.off("drain", resume);
            res.off("close", resume);
            resolve();
          };
          res.once("drain", resume);
          res.once("close", resume);
        });
      }
    }
    if (!controller.signal.aborted) res.end();
  } catch (error) {
    if (timedOut) {
      if (!res.headersSent) {
        res.status(504).json({ message: "AI response timed out. Please retry." });
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ message: "AI response timed out. Please retry." })}\n\n`);
        res.end();
      }
    } else if (!controller.signal.aborted) {
      console.error("[AI] Chat streaming error:", error);
      if (!res.headersSent) {
        res.status(500).json({ message: "AI service temporarily unavailable." });
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ message: "AI service stream interrupted." })}\n\n`);
        res.end();
      }
    }
  } finally {
    clearTimeout(timeout);
  }
});

Airoutes.post("/quiz/generate", protect, async (req, res) => {
  try {
    const { sourceContent, course, meetingTitle } = req.body ?? {};
    const source = validateQuizSource(sourceContent);
    const userId = req.user._id.toString();

    if (rateLimit(userId)) {
      return res.status(429).json({ message: "Too many requests. Please wait a moment." });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ message: "AI service not configured. Contact the administrator." });
    }

    const prompt = [
      "Create exactly 5 multiple-choice questions based only on the source material below.",
      "Do not use outside facts or infer facts absent from the source. If the source is insufficient, return an empty array.",
      "Each question must have exactly four distinct options and one unambiguous correctIndex (zero-based).",
      "Return only a JSON array in this shape:",
      '[{"question":"...","options":["...","...","...","..."],"correctIndex":0,"explanation":"..."}]',
      `Course label (context only, not a factual source): ${String(course ?? "").slice(0, 160)}`,
      `Meeting label (context only, not a factual source): ${String(meetingTitle ?? "").slice(0, 160)}`,
      "SOURCE MATERIAL:",
      source,
    ].join("\n\n");

    const geminiRes = await fetch(`${GEMINI_URL}?key=${process.env.GEMINI_API_KEY}`, {
      method: "POST",
      signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: "You create accurate study quizzes grounded only in user-provided source material. Follow the requested JSON contract exactly." }],
        },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 3000,
          responseMimeType: "application/json",
        },
      }),
    });
    const data = await geminiRes.json();

    if (!geminiRes.ok) {
      console.error("[AI] Gemini quiz error:", data);
      return res.status(502).json({ message: "Quiz generation failed. Please try again." });
    }

    const generatedText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    const questions = parseGeneratedQuiz(generatedText);
    if (!questions.length) {
      return res.status(422).json({ message: "There is not enough source material to create a reliable quiz. Add more class notes and try again." });
    }

    const quiz = await GeneratedQuiz.create({
      userId,
      questions: questions.map(({ question, options }) => ({ question, options })),
      solutions: questions.map(({ correctIndex, explanation }) => ({ correctIndex, explanation })),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    return res.status(201).json({
      quizId: quiz._id.toString(),
      questions: questions.map(({ question, options }, index) => ({
        id: String(index),
        question,
        options,
      })),
      pointsPerQuestion: 3,
    });
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({ message: error.message });
    }
    console.error("[AI] Quiz generation error:", error);
    return res.status(500).json({ message: "Quiz service temporarily unavailable. Please retry." });
  }
});

Airoutes.post("/quiz/grade", protect, async (req, res) => {
  try {
    const { quizId, answers } = req.body ?? {};
    if (typeof quizId !== "string" || !/^[a-f\d]{24}$/i.test(quizId) || !answers || typeof answers !== "object" || Array.isArray(answers)) {
      return res.status(400).json({ message: "A valid quiz and answer set are required." });
    }

    const quiz = await GeneratedQuiz.findOne({ _id: quizId, userId: req.user._id }).select("+solutions");
    if (!quiz || quiz.expiresAt <= new Date()) {
      return res.status(404).json({ message: "This quiz has expired or is unavailable. Create another quiz to continue." });
    }

    const questions = quiz.questions.map((question, index) => ({
      ...question.toObject(),
      ...quiz.solutions[index].toObject(),
    }));
    const result = gradeGeneratedQuiz(questions, answers);
    return res.json(result);
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({ message: error.message });
    }
    console.error("[AI] Quiz grading error:", error);
    return res.status(500).json({ message: "Quiz grading failed. Please retry." });
  }
});

export default Airoutes;