import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { authorize } from "../middleware/Rbac.js";
import { OFFICIAL_TIME_ZONE } from "../utils/officialtime.js";
import { resolveReportRange } from "../services/reportCenterService.js";

const official = (date) => DateTime.fromJSDate(date, { zone: OFFICIAL_TIME_ZONE });

describe("report center date ranges", () => {
  const now = DateTime.fromISO("2026-03-01T00:15:00", { zone: OFFICIAL_TIME_ZONE });

  it("uses Africa/Mogadishu boundaries for today", () => {
    const range = resolveReportRange({ period: "today" }, now);

    expect(official(range.start).toISO()).toBe("2026-03-01T00:00:00.000+03:00");
    expect(official(range.end).toISO()).toBe("2026-03-01T23:59:59.999+03:00");
  });

  it("resolves yesterday and the prior comparison window", () => {
    const range = resolveReportRange({ period: "yesterday" }, now);

    expect(official(range.start).toISODate()).toBe("2026-02-28");
    expect(official(range.end).toISODate()).toBe("2026-02-28");
    expect(official(range.previousStart).toISODate()).toBe("2026-02-27");
    expect(official(range.previousEnd).toISODate()).toBe("2026-02-27");
  });

  it("validates custom date order and maximum duration", () => {
    expect(() => resolveReportRange({
      period: "custom",
      startDate: "2026-03-02",
      endDate: "2026-03-01",
    }, now)).toThrow("endDate must be on or after startDate.");

    expect(() => resolveReportRange({
      period: "custom",
      startDate: "2024-01-01",
      endDate: "2026-03-01",
    }, now)).toThrow("Date ranges cannot exceed 367 days.");
  });

  it("rejects malformed ISO calendar dates and unknown periods", () => {
    expect(() => resolveReportRange({
      period: "custom",
      startDate: "2026-02-30",
      endDate: "2026-03-01",
    }, now)).toThrow("Invalid startDate");
    expect(() => resolveReportRange({ period: "thisSemester" }, now)).toThrow("Invalid period");
  });
});

describe("report center authorization", () => {
  it("rejects a librarian from admin-only report endpoints", () => {
    const response = {
      statusCode: null,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    let passed = false;

    authorize("admin")({ user: { role: "librarian" } }, response, () => { passed = true; });

    expect(response.statusCode).toBe(403);
    expect(response.body.code).toBe("error_forbidden");
    expect(passed).toBe(false);
  });

  it("allows an administrator to continue", () => {
    let passed = false;

    authorize("admin")({ user: { role: "admin" } }, {}, () => { passed = true; });

    expect(passed).toBe(true);
  });
});
