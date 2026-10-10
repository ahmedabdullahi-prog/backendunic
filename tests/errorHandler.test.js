import { describe, expect, it, vi } from "vitest";
import { errorHandler } from "../middleware/errorHandler.js";
import AppError from "../utils/AppError.js";

describe("errorHandler", () => {
  it("does not expose internal stack traces in development responses", () => {
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };

    errorHandler(
      new AppError("Invalid reset code.", 400),
      { method: "POST", originalUrl: "/api/v1/auth/reset-password" },
      response,
      vi.fn()
    );

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      success: false,
      message: "Invalid reset code.",
      errors: [],
    });
    expect(response.json.mock.calls[0][0]).not.toHaveProperty("stack");
  });
});
