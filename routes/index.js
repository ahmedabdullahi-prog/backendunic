import express from "express";
import authRoutes from "./authRoutes.js";
import seatRoutes from "./seatsRoutes.js";
import reservationRoutes from "./reservationRoutes.js";
import notificationRoutes from "./notificationRoutes.js";
import notificationDebugRoutes from "./notificationDebugRoutes.js";
import { borrowRouter } from "./Borrow.js";
import adminRoutes from "./admin.js";
import teacherRoutes from "./teacher.js";
import examRoutes from "./examRoutes.js";
import PostRoutes from "./post.js";
import CommunityRoutes from "./communityUsers.js";
import communityBookmarks from "./communityBookmarks.js";
import booksPublic, { adminBookRouter } from "./books.js";
import elibraryRoutes from "./elibraryroutes.js";
import aiRouter from "./Ai.js";
import Airoutes from "./Ai.js";
import reportRoutes from "./Reportroutes.js";
import labRoutes from "./labRoutes.js";
import designRoutes from "./designRoutes.js";
import pageRoutes from "./pageRoutes.js";
import templateRoutes from "./templateRoutes.js";
import questionBankRoutes from "./questionBankRoutes.js";
import rubricRoutes from "./rubricRoutes.js";
import gradeAppealRoutes from "./gradeAppealRoutes.js";
import studentResultRoutes from "./studentResultRoutes.js";
import roadmapRoutes from "./roadmapRoutes.js";
import groupRoutes from "./groupRoutes.js";
import meetingRoutes from "./meetingRoutes.js";
import chatRoutes from "./chatRoutes.js";
import communcitysettingroutes from "./communcitysettingroutes.js";
import dashboardRoutes from "./dashboardRoutes.js";
import uploadRoutes from "./uploadRoutes.js";
import usebRoutes from "./usebRoutes.js";

const apiRoutes = express.Router();

console.log("API ROUTES LOADED");

// ─────────────────────────────
// USEB ROUTES (UniCore Secure Exam Browser)
// ─────────────────────────────
apiRoutes.use("/useb", usebRoutes);

// ─────────────────────────────
// AUTH ROUTES
// ─────────────────────────────
apiRoutes.use("/auth", authRoutes);

// ─────────────────────────────
// SEAT ROUTES
// ─────────────────────────────
apiRoutes.use("/seats", seatRoutes);

// ─────────────────────────────
// RESERVATION ROUTES
// ─────────────────────────────
apiRoutes.use("/reservations", reservationRoutes);

// ─────────────────────────────
// BORROW ROUTES
// ─────────────────────────────
apiRoutes.use("/borrows", borrowRouter);

// ─────────────────────────────
// NOTIFICATION ROUTES
// ─────────────────────────────
apiRoutes.use("/notifications", notificationRoutes);

// ─────────────────────────────
// NOTIFICATION DEBUG ROUTES
// (Remove in production!)
// ─────────────────────────────
apiRoutes.use("/debug/notifications", notificationDebugRoutes);

// ─────────────────────────────
// Admin ROUTES
// ─────────────────────────────
apiRoutes.use("/admin", adminRoutes);

// ─────────────────────────────
// Teacher ROUTES
// ─────────────────────────────
apiRoutes.use("/teacher", teacherRoutes);

// ─────────────────────────────
// Exam ROUTES
// ─────────────────────────────
apiRoutes.use("/exams", examRoutes);
apiRoutes.use("/exams/teacher", examRoutes); // compatibility alias for legacy frontend paths

// ─────────────────────────────
// communcity ROUTES
// ─────────────────────────────

apiRoutes.use("/posts", PostRoutes);
apiRoutes.use("/communityusers/settings", communcitysettingroutes);
apiRoutes.use("/communityusers", CommunityRoutes);
apiRoutes.use("/bookmarks", communityBookmarks);
apiRoutes.use("/roadmaps", roadmapRoutes);
apiRoutes.use("/groups", groupRoutes);
apiRoutes.use("/meetings", meetingRoutes);
apiRoutes.use("/chat", chatRoutes);


// ─────────────────────────────
// e-library ROUTES
// ─────────────────────────────
apiRoutes.use("/books", booksPublic);
apiRoutes.use("/admin/books", adminBookRouter);

// Ensure posts are still mounted
apiRoutes.use("/posts", PostRoutes);

// e-library (user-specific) routes
apiRoutes.use("/e-library", elibraryRoutes);

// AI proxy (chat) routes
apiRoutes.use("/ai", Airoutes);

apiRoutes.use("/admin/reports", reportRoutes);


apiRoutes.use("/labs", labRoutes);

// ─────────────────────────────
// DESIGN ROUTES
// ─────────────────────────────
apiRoutes.use("/designs", designRoutes);
apiRoutes.use("/pages", pageRoutes);
apiRoutes.use("/templates", templateRoutes);

// ─────────────────────────────
// GRADING SYSTEM ROUTES
// ─────────────────────────────
apiRoutes.use("/question-bank", questionBankRoutes);
apiRoutes.use("/rubrics", rubricRoutes);
apiRoutes.use("/grade-appeals", gradeAppealRoutes);
apiRoutes.use("/student/results", studentResultRoutes);

apiRoutes.use("/dashboard", dashboardRoutes);

// ─────────────────────────────
// UPLOAD ROUTES
// ─────────────────────────────
apiRoutes.use("/upload", uploadRoutes);

export default apiRoutes;