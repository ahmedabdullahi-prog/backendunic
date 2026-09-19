// controller/reportController.js
import { buildReport } from "../services/reportService.js";

const parseParams = (req) => ({
  period: (req.query.period || "daily").toLowerCase(),
  date: req.query.date || undefined,
});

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
    const buffer = await generateReportPdf(report);

    const filename = `uniso-library-${report.period}-report-${new Date(report.range.start).toISOString().slice(0, 10)}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
};

// GET /admin/reports/export/excel?period=...&date=...
export const exportReportExcel = async (req, res, next) => {
  try {
    const { period, date } = parseParams(req);
    const report = await buildReport({ period, date });
    const buffer = await generateReportExcel(report);

    const filename = `uniso-library-${report.period}-report-${new Date(report.range.start).toISOString().slice(0, 10)}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
};