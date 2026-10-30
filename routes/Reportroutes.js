// routes/reportRoutes.js
// Mount at /admin/reports

import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { authorize } from "../middleware/Rbac.js";
import {
  exportReportCenterCsv,
  exportReportCenterExcel,
  exportReportCenterPdf,
  exportReportExcel,
  exportReportPdf,
  getReport,
  getReportCenter,
  getReportCenterRecords,
} from "../controller/reportcontroller.js";

const reportRoutes = express.Router();

reportRoutes.use(protect, authorize("admin"));
reportRoutes.get("/center", authorize("admin"), getReportCenter);
reportRoutes.get("/center/records", authorize("admin"), getReportCenterRecords);
reportRoutes.get("/center/export/csv", authorize("admin"), exportReportCenterCsv);
reportRoutes.get("/center/export/pdf", authorize("admin"), exportReportCenterPdf);
reportRoutes.get("/center/export/excel", authorize("admin"), exportReportCenterExcel);
reportRoutes.get("/", getReport);
reportRoutes.get("/export/pdf", exportReportPdf);
reportRoutes.get("/export/excel", exportReportExcel);

export default reportRoutes;
