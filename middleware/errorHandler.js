import { AppError } from "../utils/AppError.js";

export const notFoundHandler = (req, res, next) => {
  next(new AppError(`Route not found: ${req.originalUrl}`, 404));
};

export const errorHandler = (err, req, res, _next) => {
  let statusCode = err.statusCode || 500;
  let message = err.message || "Internal server error";
  let errors = err.errors || [];

  if (err.name === "ValidationError") {
    statusCode = 400;
    message = "Validation error";
    errors = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
  } else if (err.code === 11000) {
    statusCode = 409;
    const field = Object.keys(err.keyPattern || {})[0] || "field";
    message = `Duplicate value for ${field}`;
    errors = [{ field, message: `Duplicate value entered for ${field}` }];
  } else if (err.name === "CastError") {
    statusCode = 400;
    message = "Invalid resource id";
    errors = [{ field: err.path, message: `Invalid ID format for ${err.path}` }];
  } else if (err.name === "ZodError") {
    statusCode = 400;
    message = "Input validation failed";
    errors = err.issues ? err.issues.map((i) => ({ field: i.path.join("."), message: i.message })) : [];
  }

  if (statusCode >= 500) {
    console.error(`[Error 500] ${req.method} ${req.originalUrl}:`, err);
  }

  const payload = {
    success: false,
    message,
    errors,
  };

  if (process.env.NODE_ENV !== "production") {
    payload.stack = err.stack;
  }

  res.status(statusCode).json(payload);
};
