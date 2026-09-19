import express from "express";
import {
  getTeacherDashboard,
  getTeacherClasses,
  getTeacherClassDetail,
  createTeacherClass,
  updateTeacherClass,
  deleteTeacherClass,
} from "../controller/TeacherController.js";
import { protectTeacher } from "../middleware/ProtectTeacher.js";

const teacherRoutes = express.Router();

teacherRoutes.use(protectTeacher);

teacherRoutes.get("/dashboard", getTeacherDashboard);
teacherRoutes.get("/classes", getTeacherClasses);
teacherRoutes.post("/classes", createTeacherClass);
teacherRoutes.put("/classes/:classId", updateTeacherClass);
teacherRoutes.delete("/classes/:classId", deleteTeacherClass);
teacherRoutes.get("/classes/:classId", getTeacherClassDetail);

export default teacherRoutes;