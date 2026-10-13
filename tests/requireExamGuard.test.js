import { describe, expect, it, vi } from "vitest";
import { requireExamGuard } from "../middleware/RequireExamGuard.js";

describe("ExamGuard-only exam session middleware", () => {
  it("allows requests carrying the verified ExamGuard client claim", () => {
    const next = vi.fn();
    requireExamGuard({ authClient: "examguard" }, {}, next);
    expect(next).toHaveBeenCalledWith();
  });

  it("rejects web and missing client identities", () => {
    for (const authClient of ["web", undefined]) {
      const next = vi.fn();
      requireExamGuard({ authClient }, {}, next);
      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 403,
          message: "Open this exam in UniCORE ExamGuard.",
        }),
      );
    }
  });
});
