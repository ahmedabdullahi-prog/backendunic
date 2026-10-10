// routes/ai.js — Uniso E-Library AI proxy
// Server-side Gemini calls so the API key is never exposed to the browser.
// Requires: GEMINI_API_KEY in your .env

import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";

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

    // Convert chat history to Gemini format
    const contents = messages.map((m) => ({
      role:  m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const body = {
      system_instruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
      contents,
      generationConfig: {
        temperature:     0.4,
        maxOutputTokens: 1500,
        topP:            0.9,
      },
      safetySettings: [
        { category: "HARM_CATEGORY_HARASSMENT",        threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_HATE_SPEECH",       threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
      ],
    };

    const geminiRes = await fetch(`${GEMINI_URL}?key=${process.env.GEMINI_API_KEY}`, {
      method:  "POST",
      signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify(body),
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

export default Airoutes;