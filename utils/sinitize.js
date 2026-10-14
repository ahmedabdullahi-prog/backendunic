import xss from 'xss';

const sourceAnswerTypes = new Set([
  "lab",
  "labhtml",
  "programming",
  "html_css_js",
  "react_project",
]);

export const sanitizeMongo = (req, res, next) => {
  const preservesStudentAnswers =
    /^\/api(?:\/v1)?\/exams\/student\/[^/]+\/(?:submit|autosave)\/?$/u.test(req.path || "");

  const sanitize = (obj, inStudentAnswers = false) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      obj.forEach((item) => sanitize(item, inStudentAnswers));
      return;
    }
    for (const key of Object.keys(obj)) {
      if (
        preservesStudentAnswers &&
        inStudentAnswers &&
        key === "answer" &&
        sourceAnswerTypes.has(obj.type)
      ) continue;
      if (key.startsWith('$') || key.includes('.')) {
        delete obj[key];
      } else {
        sanitize(obj[key], preservesStudentAnswers && key === "answers");
      }
    }
  };
  sanitize(req.body);
  sanitize(req.params);
  next();
};

export const sanitizeXSS = (req, res, next) => {
  const preservesStudentAnswers =
    /^\/api(?:\/v1)?\/exams\/student\/[^/]+\/(?:submit|autosave)\/?$/u.test(req.path);

  const clean = (obj, inStudentAnswers = false) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      obj.forEach((item) => clean(item, inStudentAnswers));
      return;
    }
    for (const key of Object.keys(obj)) {
      if (
        preservesStudentAnswers &&
        inStudentAnswers &&
        key === "answer" &&
        sourceAnswerTypes.has(obj.type)
      ) continue;
      if (typeof obj[key] === 'string') {
        obj[key] = xss(obj[key]);
      } else {
        clean(obj[key], preservesStudentAnswers && key === "answers");
      }
    }
  };
  clean(req.body);
  next();
};