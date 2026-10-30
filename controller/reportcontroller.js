// controller/reportController.js
import ExcelJS from "exceljs";
import { DateTime } from "luxon";
import PDFDocument from "pdfkit";
import { buildReport } from "../services/reportService.js";
import {
  buildReportCenter,
  listReportCenterRecords,
} from "../services/reportCenterService.js";

const parseParams = (req) => ({
  period: (req.query.period || "daily").toLowerCase(),
  date: req.query.date || undefined,
});

const csvCell = (value) => {
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  const safe = /^[=+\-@]/.test(raw || "") ? `'${raw}` : raw || "";
  return `"${String(safe).replaceAll('"', '""')}"`;
};

const setPrivateReportHeaders = (res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
};

const reportStartDate = (report) => report.timezone
  ? DateTime.fromJSDate(report.range.start, { zone: report.timezone }).toFormat("yyyy-MM-dd")
  : new Date(report.range.start).toISOString().slice(0, 10);

const safeSpreadsheetValue = (value) => {
  const text = value == null ? "" : String(value);
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
};

const flattenReport = (value, prefix = "", rows = []) => {
  if (value == null || typeof value !== "object" || value instanceof Date) {
    rows.push([prefix, value instanceof Date ? value.toISOString() : value ?? ""]);
    return rows;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => flattenReport(item, `${prefix}[${index + 1}]`, rows));
    if (!value.length) rows.push([prefix, ""]);
    return rows;
  }
  for (const [key, nested] of Object.entries(value)) {
    flattenReport(nested, prefix ? `${prefix}.${key}` : key, rows);
  }
  return rows;
};

const createPdfBuffer = (title, report, rows) => new Promise((resolve, reject) => {
  const document = new PDFDocument({ size: "A4", margin: 48, info: { Title: title, Author: "UniCORE" } });
  const chunks = [];
  document.on("data", (chunk) => chunks.push(chunk));
  document.on("end", () => resolve(Buffer.concat(chunks)));
  document.on("error", reject);
  document.fontSize(20).fillColor("#2525a8").text(title);
  document.moveDown(0.5).fontSize(10).fillColor("#444444")
    .text(`Reporting period: ${report.range?.label || report.rangeLabel || "—"}`)
    .text(`Generated: ${new Date(report.generatedAt || Date.now()).toISOString()}`);
  if (report.timezone) document.text(`Timezone: ${report.timezone}`);
  if (report.filters) document.text(`Filters: ${JSON.stringify(report.filters)}`);
  document.moveDown().fontSize(9).fillColor("#111111");
  for (const [metric, value] of rows) {
    const text = `${metric}: ${value == null ? "" : String(value)}`.replace(/[\r\n]+/g, " ").slice(0, 1000);
    document.text(text, { paragraphGap: 3 });
  }
  document.end();
});

const createExcelBuffer = async (title, report, rows) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "UniCORE";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Report");
  sheet.columns = [
    { key: "metric", width: 58 },
    { key: "value", width: 76 },
  ];
  sheet.addRow({ metric: title, value: "" });
  sheet.addRow({ metric: "Reporting period", value: report.range?.label || report.rangeLabel || "—" });
  sheet.addRow({ metric: "Generated", value: new Date(report.generatedAt || Date.now()).toISOString() });
  if (report.timezone) sheet.addRow({ metric: "Timezone", value: report.timezone });
  if (report.filters) sheet.addRow({ metric: "Applied filters", value: JSON.stringify(report.filters) });
  sheet.addRow([]);
  const headerRow = sheet.addRow({ metric: "Metric", value: "Value" });
  sheet.addRows(rows.map(([metric, value]) => ({
    metric: safeSpreadsheetValue(metric),
    value: safeSpreadsheetValue(value),
  })));
  sheet.getRow(1).font = { bold: true, color: { argb: "FF2525A8" }, size: 16 };
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2525A8" } };
  sheet.views = [{ state: "frozen", ySplit: headerRow.number }];
  return workbook.xlsx.writeBuffer();
};

const sendReportFile = async (res, title, report, format, filename) => {
  const rows = report.sections
    ? [
      ...flattenReport(report.overview, "Overview"),
      ...flattenReport(report.sections, "Sections"),
      ...flattenReport(report.dataSources, "Data sources"),
      ...flattenReport(report.limitations, "Limitations"),
    ]
    : flattenReport(report.summary || report);
  const buffer = format === "pdf"
    ? await createPdfBuffer(title, report, rows)
    : await createExcelBuffer(title, report, rows);
  setPrivateReportHeaders(res);
  res.setHeader(
    "Content-Type",
    format === "pdf"
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(buffer);
};

export const getReportCenter = async (req, res, next) => {
  try {
    const report = await buildReportCenter(req.query);
    setPrivateReportHeaders(res);
    res.json({ success: true, data: report });
  } catch (err) {
    next(err);
  }
};

export const getReportCenterRecords = async (req, res, next) => {
  try {
    const records = await listReportCenterRecords(req.query);
    setPrivateReportHeaders(res);
    res.json({ success: true, data: records });
  } catch (err) {
    next(err);
  }
};

export const exportReportCenterCsv = async (req, res, next) => {
  try {
    const report = await buildReportCenter(req.query);
    const rows = [
      ["Report", report.title],
      ["Reporting period", report.range.label],
      ["Timezone", report.timezone],
      ["Generated at", report.generatedAt.toISOString()],
      ["Applied filters", JSON.stringify(report.filters)],
      [],
      ...flattenReport(report.overview, "Overview"),
      ...flattenReport(report.sections, "Sections"),
      ...flattenReport(report.dataSources, "Data sources"),
      ...flattenReport(report.limitations, "Limitations"),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
    const date = reportStartDate(report);
    setPrivateReportHeaders(res);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="unicore-system-report-${date}.csv"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
};

export const exportReportCenterPdf = async (req, res, next) => {
  try {
    const report = await buildReportCenter(req.query);
    const date = reportStartDate(report);
    await sendReportFile(res, report.title, report, "pdf", `unicore-system-report-${date}.pdf`);
  } catch (err) {
    next(err);
  }
};

export const exportReportCenterExcel = async (req, res, next) => {
  try {
    const report = await buildReportCenter(req.query);
    const date = reportStartDate(report);
    await sendReportFile(res, report.title, report, "excel", `unicore-system-report-${date}.xlsx`);
  } catch (err) {
    next(err);
  }
};

// GET /admin/reports?period=daily|weekly|monthly&date=YYYY-MM-DD
// Powers the on-screen Reports page.
export const getReport = async (req, res, next) => {
  try {
    const { period, date } = parseParams(req);
    const report = await buildReport({ period, date });
    res.json({ success: true, data: report });
  } catch (err) {
    next(err);
  }
};

// GET /admin/reports/export/pdf?period=...&date=...
export const exportReportPdf = async (req, res, next) => {
  try {
    const { period, date } = parseParams(req);
    const report = await buildReport({ period, date });
    const filename = `uniso-library-${report.period}-report-${new Date(report.range.start).toISOString().slice(0, 10)}.pdf`;
    await sendReportFile(res, "UniCORE Library Report", report, "pdf", filename);
  } catch (err) {
    next(err);
  }
};

// GET /admin/reports/export/excel?period=...&date=...
export const exportReportExcel = async (req, res, next) => {
  try {
    const { period, date } = parseParams(req);
    const report = await buildReport({ period, date });
    const filename = `uniso-library-${report.period}-report-${new Date(report.range.start).toISOString().slice(0, 10)}.xlsx`;
    await sendReportFile(res, "UniCORE Library Report", report, "excel", filename);
  } catch (err) {
    next(err);
  }
};