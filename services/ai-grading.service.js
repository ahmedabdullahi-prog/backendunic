/**
 * ai-grading.service.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Gemini API integration for:
 *   1. Teacher AI Assist  — per-question suggestions (never auto-applies)
 *   2. Student AI Feedback — post-publish personalized explanations
 * ─────────────────────────────────────────────────────────────────────────────
 */

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_URL   = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

async function callGemini(systemPrompt, userMessage) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not set in backend .env");
  }

  const res = await fetch(`${GEMINI_URL}?key=${process.env.GEMINI_API_KEY}`, {
    method: "POST",
    signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userMessage }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 2048 },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || "Gemini API error");
  }

  const raw     = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
  const cleaned = raw.replace(/```json|```/g, "").trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    // Return raw text wrapped if JSON parse fails
    return { raw: cleaned };
  }
}

/**
 * Generate teacher grading assistance for a single answer.
 *
 * @param {object} opts
 * @param {string} opts.questionText
 * @param {string} opts.questionType
 * @param {number} opts.maxMarks
 * @param {string} opts.studentAnswer     — stringified student answer
 * @param {string} [opts.codeOutput]
 * @param {string} [opts.expectedOutput]
 * @param {object} [opts.rubric]          — { criteria: [{name, maxPoints}] }
 * @returns {Promise<object>}
 */
export async function getTeacherAiAssist({
  questionText,
  questionType,
  maxMarks,
  studentAnswer,
  codeOutput      = "",
  expectedOutput  = "",
  rubric          = null,
}) {
  const rubricSection = rubric?.criteria?.length
    ? `\nRubric Criteria:\n${rubric.criteria.map((c) => `  - ${c.name}: ${c.maxPoints} pts`).join("\n")}`
    : "";

  const codeSection = codeOutput
    ? `\nStudent Code Output:\n${codeOutput}\nExpected Output:\n${expectedOutput}`
    : "";

  const systemPrompt = `You are a professional university exam grader assistant.
Your role is to ASSIST the teacher — you must NEVER automatically change any score.
Provide objective analysis. Be concise and specific.
Return ONLY valid JSON — no markdown fences, no commentary.`;

  const userMessage = `Analyze this student answer for grading assistance.

Question (${questionType}, max ${maxMarks} pts):
${questionText}
${rubricSection}

Student Answer:
${String(studentAnswer || "(no answer provided)")}
${codeSection}

Return JSON matching this exact schema:
{
  "summary": "2-3 sentence overall assessment",
  "strengths": ["list of things done well"],
  "weaknesses": ["list of issues or gaps"],
  "missingConcepts": ["concepts the student missed"],
  "suggestedScore": <number between 0 and ${maxMarks}>,
  "suggestedFeedback": "constructive feedback to show the student",
  "codeReview": {
    "logic": "assessment of code logic",
    "style": "coding style notes",
    "efficiency": "time/space complexity notes",
    "bugs": ["list of bugs found"]
  }
}`;

  const result = await callGemini(systemPrompt, userMessage);
  // Clamp suggested score to valid range
  if (typeof result.suggestedScore === "number") {
    result.suggestedScore = Math.max(0, Math.min(result.suggestedScore, maxMarks));
  }
  return result;
}

/**
 * Generate student-facing AI feedback for all answers in a submission.
 *
 * @param {Array}  answers      — submission.answers[]
 * @param {object} exam         — full exam document (for question text + correct answer)
 * @returns {Promise<Array<{questionId, feedback}>>}
 */
export async function generateStudentFeedback(answers, exam) {
  const results = [];

  for (const ans of answers) {
    const question = exam.questions.id(ans.questionId);
    if (!question) continue;

    const systemPrompt = `You are a helpful, encouraging university tutor explaining exam results to a student.
Be educational, specific, and constructive. Never say just "wrong."
Help the student understand what they missed and how to improve.
Return ONLY valid JSON — no markdown fences.`;

    const studentAnswerStr = Array.isArray(ans.answer)
      ? ans.answer.join(", ")
      : String(ans.answer ?? "(no answer)");

    const correctAnswerStr = question.answer !== undefined
      ? (Array.isArray(question.answer)
          ? question.answer.join(", ")
          : String(question.answer))
      : "See teacher feedback";

    const userMessage = `Question Type: ${question.type}
Question: ${question.question}
Student's Answer: ${studentAnswerStr}
Student's Score: ${ans.finalScore} / ${question.marks}
Correct Answer: ${correctAnswerStr}
Teacher's Feedback: ${ans.teacherFeedback || "(none)"}

Return JSON:
{
  "explanation": "Why this answer received this score (be specific)",
  "correctApproach": "What the student should have done or written",
  "conceptsToReview": ["topic1", "topic2"],
  "encouragement": "A motivational sentence to help the student improve"
}`;

    try {
      const feedback = await callGemini(systemPrompt, userMessage);
      results.push({ questionId: ans.questionId.toString(), feedback });
    } catch (err) {
      // Non-fatal: skip this question's AI feedback
      results.push({
        questionId: ans.questionId.toString(),
        feedback: { explanation: "AI feedback unavailable.", conceptsToReview: [], encouragement: "Keep studying!" },
      });
    }
  }

  return results;
}
