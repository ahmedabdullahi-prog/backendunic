import { describe, expect, it } from "vitest";
import { canLogCheatingForSubmission } from "../utils/examSessionUtils.js";

describe("canLogCheatingForSubmission", () => {
  it("allows cheating logs for in-progress submissions", () => {
    expect(canLogCheatingForSubmission({ status: "in-progress" })).toBe(true);
  });

  it("allows cheating logs for active submissions that were already marked submitted", () => {
    expect(canLogCheatingForSubmission({ status: "submitted", submittedAt: null })).toBe(true);
  });

  it("rejects finalized submissions", () => {
    expect(canLogCheatingForSubmission({ status: "auto-graded" })).toBe(false);
    expect(canLogCheatingForSubmission({ status: "graded" })).toBe(false);
  });
});
