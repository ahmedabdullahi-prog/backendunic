import express from "express";
import { getStudentIdentityQr } from "../controller/libraryController.js";
import { protect } from "../middleware/AuthMiddleware.js";
import { authorize } from "../middleware/authorize.js";

const libraryRoutes = express.Router();

libraryRoutes.get("/student-qr", protect, authorize("student"), getStudentIdentityQr);

export default libraryRoutes;
