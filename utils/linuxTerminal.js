import { AppError } from "./AppError.js";

export const isLinuxTerminalEnabled = (env = process.env) =>
  env.ENABLE_LINUX_TERMINAL === "true";

export const requireLinuxTerminalEnabled = (req, res, next) => {
  if (!isLinuxTerminalEnabled()) {
    return res.status(503).json({
      success: false,
      message: "Linux Terminal is temporarily unavailable.",
      code: "LINUX_TERMINAL_UNAVAILABLE",
    });
  }
  return next();
};

export const validateLinuxTerminalQuestions = (questions) => {
  if (
    !isLinuxTerminalEnabled() &&
    Array.isArray(questions) &&
    questions.some((question) => question?.type === "os_linux")
  ) {
    throw new AppError("Linux Terminal activities are temporarily unavailable.", 503);
  }
};
