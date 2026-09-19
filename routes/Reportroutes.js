// routes/reportRoutes.js
// Mount at /admin/reports

import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { authorize } from "../middleware/Rbac.js";
import { getReport, exportReportPdf, exportReportExcel } from "../controller/reportcontroller.js";

const reportRoutes = express.Router();

reportRoutes.use(protect, authorize("admin", "librarian"));
reportRoutes.get("/", getReport);
reportRoutes.get("/export/pdf", exportReportPdf);
reportRoutes.get("/export/excel", exportReportExcel);

export default reportRoutes;
