const QUIZ_QUESTION_COUNT = 5;
const POINTS_PER_QUESTION = 3;
const MAX_SOURCE_LENGTH = 12000;

export function validateQuizSource(value) {
  if (typeof value !== "string") {
    const error = new Error("Paste class notes or source material before generating a quiz.");
    error.statusCode = 400;
    throw error;
  }

  const source = value.trim();
  if (source.length < 30 || source.length > MAX_SOURCE_LENGTH) {
    const error = new Error(`Source material must be between 30 and ${MAX_SOURCE_LENGTH} characters.`);
    error.statusCode = 400;
    throw error;
  }
  return source;
}

export function parseGeneratedQuiz(rawText) {
  if (typeof rawText !== "string") return [];

  const cleaned = rawText.trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed) || parsed.length !== QUIZ_QUESTION_COUNT) return [];

  const questions = parsed.map((question) => {
    if (
      typeof question?.question !== "string" ||
      !question.question.trim() ||
      question.question.trim().length > 500 ||
      !Array.isArray(question.options) ||
      question.options.length !== 4 ||
      question.options.some((option) => typeof option !== "string" || !option.trim() || option.trim().length > 300) ||
      new Set(question.options.map((option) => option.trim().toLocaleLowerCase())).size !== 4 ||
      !Number.isInteger(question.correctIndex) ||
      question.correctIndex < 0 ||
      question.correctIndex > 3 ||
      typeof question.explanation !== "string" ||
      !question.explanation.trim() ||
      question.explanation.trim().length > 1000
    ) {
      return null;
    }

    return {
      question: question.question.trim(),
      options: question.options.map((option) => option.trim()),
      correctIndex: question.correctIndex,
      explanation: question.explanation.trim(),
    };
  });

  return questions.some((question) => !question) ? [] : questions;
}

export function gradeGeneratedQuiz(questions, answers) {
  if (!Array.isArray(questions) || !questions.length || !answers || typeof answers !== "object" || Array.isArray(answers)) {
    const error = new Error("A valid quiz and answer set are required.");
    error.statusCode = 400;
    throw error;
  }

  const allowedKeys = new Set(questions.map((_, index) => String(index)));
  if (Object.keys(answers).some((key) => !allowedKeys.has(key))) {
    const error = new Error("Answers contain an unknown question.");
    error.statusCode = 400;
    throw error;
  }

  let score = 0;
  const results = questions.map((question, index) => {
    const answer = answers[index] ?? null;
    if (answer !== null && (!Number.isInteger(answer) || answer < 0 || answer >= question.options.length)) {
      const error = new Error(`Answer for question ${index + 1} is invalid.`);
      error.statusCode = 400;
      throw error;
    }
    const pointsAwarded = answer === question.correctIndex ? POINTS_PER_QUESTION : 0;
    score += pointsAwarded;
    return {
      questionIndex: index,
      selectedIndex: answer,
      correctIndex: question.correctIndex,
      explanation: question.explanation,
      pointsAwarded,
    };
  });

  return {
    score,
    totalPoints: questions.length * POINTS_PER_QUESTION,
    pointsPerQuestion: POINTS_PER_QUESTION,
    results,
  };
}
