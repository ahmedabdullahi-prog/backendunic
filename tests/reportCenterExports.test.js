import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/reportCenterService.js", () => ({
  buildReportCenter: vi.fn(),
  listReportCenterRecords: vi.fn(),
}));

import { buildReportCenter } from "../services/reportCenterService.js";
import {
  exportReportCenterCsv,
  exportReportCenterExcel,
  exportReportCenterPdf,
} from "../controller/reportcontroller.js";

const report = {
  title: "UniCORE system report",
  generatedAt: new Date("2026-03-01T10:00:00.000Z"),
  timezone: "Africa/Mogadishu",
  range: {
    label: "Mar 1, 2026 – Mar 1, 2026",
    start: new Date("2026-02-28T21:00:00.000Z"),
    end: new Date("2026-03-01T20:59:59.999Z"),
  },
  filters: { department: null },
  overview: { students: { value: 7 }, note: "=SUM(1,1)" },
  sections: {
    collaboration: {
      privateChat: { messagesInPeriod: 2, contentExposed: false },
    },
  },
  dataSources: ["User"],
  limitations: ["Historical uptime unavailable."],
};

const createResponse = () => ({
  headers: {},
  body: null,
  setHeader(name, value) {
    this.headers[name] = value;
    return this;
  },
  send(body) {
    this.body = body;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  buildReportCenter.mockResolvedValue(report);
});

describe("report center exports", () => {
  it("exports formula-safe CSV with reporting metadata and privacy-safe aggregates", async () => {
    const res = createResponse();
    await exportReportCenterCsv({ query: {} }, res, (error) => { throw error; });

    expect(res.headers["Content-Type"]).toBe("text/csv; charset=utf-8");
    expect(res.body.startsWith("\uFEFF")).toBe(true);
    expect(res.body).toContain("\"Overview.note\",\"'=SUM(1,1)\"");
    expect(res.body).toContain("messagesInPeriod");
    expect(res.body).not.toContain("message contents");
  });

  it("creates a valid PDF download", async () => {
    const res = createResponse();
    await exportReportCenterPdf({ query: {} }, res, (error) => { throw error; });

    expect(res.headers["Content-Type"]).toBe("application/pdf");
    expect(res.headers["Content-Disposition"]).toContain(".pdf");
    expect(res.body.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("creates a valid Excel workbook download", async () => {
    const res = createResponse();
    await exportReportCenterExcel({ query: {} }, res, (error) => { throw error; });

    expect(res.headers["Content-Type"]).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(res.headers["Content-Disposition"]).toContain(".xlsx");
    expect(Buffer.from(res.body).subarray(0, 2).toString()).toBe("PK");
  });
});
