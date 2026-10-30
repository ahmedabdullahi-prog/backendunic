import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { authorize } from "../middleware/authorize.js";
import {
    issueBook,
    returnBook,
    extendDueDate,
    markLost,
    listBorrows,
    getBorrow,
    getBorrowStats,
    getMyBorrows,
    searchStudents,
} from "../controller/BorrowController.js";

// ─────────────────────────────────────────────────────────────────────────────
// STUDENT routes  →  mounted at  /api/v1/borrows  in routes/index.js
// ─────────────────────────────────────────────────────────────────────────────
export const borrowRouter = express.Router();

borrowRouter.use(protect);
borrowRouter.get("/my", getMyBorrows);

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN routes  →  mounted at  /api/v1/admin/borrows  in admin.js router
// ─────────────────────────────────────────────────────────────────────────────
export const adminBorrowRouter = express.Router();

adminBorrowRouter.use(protect);
adminBorrowRouter.use(authorize("admin", "librarian"));

adminBorrowRouter.get("/students/search", searchStudents);
adminBorrowRouter.get("/", listBorrows);
adminBorrowRouter.get("/:id", getBorrow);
adminBorrowRouter.post("/", issueBook);
adminBorrowRouter.post("/:id/return", returnBook);
adminBorrowRouter.patch("/:id/extend", authorize("admin"), extendDueDate);
adminBorrowRouter.patch("/:id/lost", authorize("admin"), markLost);

export default adminBorrowRouter;