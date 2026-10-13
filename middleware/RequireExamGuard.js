import AppError from "../utils/AppError.js";

export function requireExamGuard(req, res, next) {
  if (req.authClient !== "examguard") {
    return next(new AppError("Open this exam in UniCORE ExamGuard.", 403));
  }
  return next();
}
