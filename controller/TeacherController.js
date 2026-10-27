import Class from "../model/class.js";
import Course from "../model/course.js";
import Teacher from "../model/Teacher.js";
import User from "../model/User.js";
import Registry from "../model/Registry.js";
import UniversityStudent from "../model/UniversityStudent.js";
import { ensureUserGroups } from "../services/groupProvisioning.js";
import { AppError } from "../utils/AppError.js";
import { catchAsync } from "../utils/catchAsync.js";

// ─── Helper: verify the authenticated user is a Teacher and get their Teacher._id ───
// Assumes req.user is populated by your auth middleware.
// Your auth middleware should attach { _id, role } (or { teacherId }) to req.user.
// Adjust the field name below to match your actual JWT payload.

const getTeacherId = async (req) => {
  const teacher = await Teacher.findOne({ userId: req.user._id }).select("_id");
  if (!teacher) throw new AppError("Teacher profile not found", 404);
  return teacher._id;
};

const synchronizeUserGroups = async (userId) => {
  if (!userId) return;
  const user = await User.findById(userId);
  if (user) await ensureUserGroups(user);
};

const synchronizeClassStudentGroups = async (classRecord) => {
  const studentRecords = await UniversityStudent.find({
    $or: [
      { classes: classRecord._id },
      { _id: { $in: classRecord.students || [] } },
    ],
  }).select("userId registryId").lean();
  const userIds = studentRecords.map((student) => student.userId).filter(Boolean);
  const registryIds = studentRecords.map((student) => student.registryId).filter(Boolean);
  const users = userIds.length || registryIds.length
    ? await User.find({
      role: "student",
      $or: [
        ...(userIds.length ? [{ _id: { $in: userIds } }] : []),
        ...(registryIds.length ? [{ registryId: { $in: registryIds } }] : []),
      ],
    })
    : [];
  await Promise.all(users.map((user) => ensureUserGroups(user)));
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/teacher/dashboard
// Returns: stats (classes, students, upcoming exams, pending grading) +
//          upcoming exams list + recent enrollments
// ─────────────────────────────────────────────────────────────────────────────
export const getTeacherDashboard = catchAsync(async (req, res) => {
  const teacherId = await getTeacherId(req);

  // 1. Fetch all classes taught by this teacher (populate course info)
  const classes = await Class.find({ teacherId }).populate("courseId", "title courseCode credits");

  const classIds = classes.map((c) => c._id);
  const totalClasses = classes.length;

  // 2. Count unique students across all classes
  const studentIdSets = classes.map((c) => c.students.map(String));
  const allStudentIds = [...new Set(studentIdSets.flat())];
  const totalStudents = allStudentIds.length;

  // 3. Build upcoming exams list from classes (exam dates stored on class schedule)
  //    We use the class schedule as a proxy for "upcoming sessions / exams".
  //    Adapt this section if you have a separate Exam model.
  const upcomingExams = classes
    .filter((c) => c.schedule?.day && c.schedule?.time)
    .slice(0, 5)
    .map((c) => ({
      id: c._id,
      title: c.courseId?.title ?? "—",
      classCode: c.classCode,
      schedule: c.schedule,
      studentCount: c.students.length,
      semester: c.semester,
      year: c.year,
    }));

  // 4. Recent student enrollments (last 7 days) across teacher's classes
  const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const recentStudents = await UniversityStudent.find({
    classes: { $in: classIds },
    createdAt: { $gte: oneWeekAgo },
  })
    .select("fullName universityId department createdAt")
    .sort({ createdAt: -1 })
    .limit(5);

  // 5. Per-class student counts (for the classes overview)
  const classStats = classes.map((c) => ({
    classCode: c.classCode,
    courseName: c.courseId?.title ?? "—",
    studentCount: c.students.length,
    semester: c.semester,
    year: c.year,
  }));

  res.status(200).json({
    status: "success",
    data: {
      stats: {
        totalClasses,
        totalStudents,
        upcomingExamsCount: upcomingExams.length,
        // pendingGrading: hook up your Exam/Submission model here if you have one
        pendingGrading: 0,
      },
      upcomingExams,
      recentStudents: recentStudents.map((s) => ({
        id: s._id,
        fullName: s.fullName,
        universityId: s.universityId,
        department: s.department,
        joinedAt: s.createdAt,
      })),
      classStats,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/teacher/classes
// Returns: all classes the teacher owns, with course info and student count
// ─────────────────────────────────────────────────────────────────────────────
export const getTeacherClasses = catchAsync(async (req, res) => {
  const teacherId = await getTeacherId(req);

  const classes = await Class.find({ teacherId })
    .populate("courseId", "title courseCode department credits description")
    .sort({ year: -1, semester: -1 });

  const result = classes.map((c) => ({
    id: c._id,
    classCode: c.classCode,
    course: {
      id: c.courseId?._id,
      title: c.courseId?.title ?? "—",
      courseCode: c.courseId?.courseCode ?? "—",
      department: c.courseId?.department ?? "—",
      credits: c.courseId?.credits ?? 0,
      description: c.courseId?.description ?? "",
    },
    semester: c.semester,
    year: c.academicYear,
    schedule: c.schedule ?? {},
    studentCount: c.students.length,
    createdAt: c.createdAt,
  }));

  res.status(200).json({
    status: "success",
    results: result.length,
    data: { classes: result },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/teacher/classes/:classId
// Returns: class info + full student roster
// ─────────────────────────────────────────────────────────────────────────────
export const getTeacherClassDetail = catchAsync(async (req, res) => {
  const teacherId = await getTeacherId(req);
  const { classId } = req.params;

  const cls = await Class.findOne({ _id: classId, teacherId }).populate(
    "courseId",
    "title courseCode department credits description"
  );

  if (!cls) {
    throw new AppError("Class not found or you do not have access to it", 404);
  }

  // Fetch full student records for enrolled class members.
  // Use the class student IDs directly to avoid stale UniversityStudent.class arrays.
  const studentIds = cls.students || [];

  let students = [];
  if (studentIds.length > 0) {
    students = await UniversityStudent.find({ _id: { $in: studentIds } })
      .select("registryId userId classes enrolledCourses createdAt")
      .lean();

    const registryIds = students.map((s) => s.registryId).filter(Boolean);
    const userIds = students.map((s) => s.userId).filter(Boolean);
    const usersById = new Map(
      (await User.find({ _id: { $in: userIds } })
        .select("_id email fullName name universityId registryId role status")
        .lean())
      .map((u) => [String(u._id), u])
    );

    const registriesById = new Map(
      (await Registry.find({ _id: { $in: registryIds } })
        .select("_id universityId fullName department semester gender status isClaimed")
        .lean())
      .map((r) => [String(r._id), r])
    );

    students = students.map((student) => {
      const registry = student.registryId ? registriesById.get(String(student.registryId)) : null;
      const user = student.userId ? usersById.get(String(student.userId)) : null;
      return {
        _id: student._id,
        universityId: registry?.universityId || user?.universityId || "",
        fullName: registry?.fullName || user?.fullName || user?.name || "Unknown student",
        gender: registry?.gender || "other",
        semester: registry?.semester || null,
        department: registry?.department || "",
        email: user?.email || "",
        emailLinked: user?.email || null,
        status: registry?.status || user?.status || "active",
        isClaimed: registry?.isClaimed ?? true,
        createdAt: student.createdAt || null,
      };
    });
  }

  students.sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || "")));

  res.status(200).json({
    status: "success",
    data: {
      class: {
        id: cls._id,
        classCode: cls.classCode,
        course: {
          id: cls.courseId?._id,
          title: cls.courseId?.title ?? "—",
          courseCode: cls.courseId?.courseCode ?? "—",
          department: cls.courseId?.department ?? "—",
          credits: cls.courseId?.credits ?? 0,
          description: cls.courseId?.description ?? "",
        },
        semester: cls.semester,
        year: cls.academicYear,
        schedule: cls.schedule ?? {},
        studentCount: students.length,
        createdAt: cls.createdAt,
      },
      students: students.map((s) => ({
        id: s._id,
        universityId: s.universityId,
        fullName: s.fullName,
        gender: s.gender,
        semester: s.semester,
        department: s.department,
        email: s.emailLinked ?? s.email,
        status: s.status,
        isClaimed: s.isClaimed,
        joinedAt: s.createdAt,
      })),
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/teacher/classes
// ─────────────────────────────────────────────────────────────────────────────
export const createTeacherClass = catchAsync(async (req, res) => {
  const teacherId = await getTeacherId(req);
  const { classCode, courseCode, title, department, credits, description, semester, year, schedule } = req.body;

  if (!classCode || !courseCode || !title || !semester || !year) {
    throw new AppError("Please provide all required fields", 400);
  }

  // 1. Check if class already exists
  const existingClass = await Class.findOne({ classCode: classCode.trim().toUpperCase() });
  if (existingClass) {
    throw new AppError("Class with this class code already exists", 400);
  }

  // 2. Find or create Course
  let course = await Course.findOne({ courseCode: courseCode.trim().toUpperCase() });
  if (!course) {
    if (!department?.trim()) {
      throw new AppError("Department is required when creating a new course", 400);
    }
    course = await Course.create({
      courseCode: courseCode.trim().toUpperCase(),
      title: title.trim(),
      department: department.trim(),
      credits: credits || 3,
      description: description?.trim() || "",
      semester: Number(semester),
      coordinator: teacherId,
    });
  }

  // 3. Create Class
  const newClass = await Class.create({
    classCode: classCode.trim().toUpperCase(),
    courseId: course._id,
    teacherId,
    semester: Number(semester),
    academicYear: String(year),
    students: [],
    schedule: schedule || {},
  });
  await synchronizeUserGroups(req.user._id);

  res.status(201).json({
    status: "success",
    data: {
      class: newClass,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/teacher/classes/:classId
// ─────────────────────────────────────────────────────────────────────────────
export const updateTeacherClass = catchAsync(async (req, res) => {
  const teacherId = await getTeacherId(req);
  const { classId } = req.params;
  const { classCode, courseCode, title, department, credits, description, semester, year, schedule } = req.body;

  const cls = await Class.findOne({ _id: classId, teacherId });
  if (!cls) {
    throw new AppError("Class not found or you do not have permission", 404);
  }

  // If classCode is changing, make sure it is unique
  if (classCode && classCode.toUpperCase() !== cls.classCode) {
    const existing = await Class.findOne({ classCode: classCode.trim().toUpperCase() });
    if (existing) {
      throw new AppError("Class code already in use", 400);
    }
    cls.classCode = classCode.trim().toUpperCase();
  }

  if (semester) cls.semester = Number(semester);
  if (year) cls.academicYear = String(year);
  if (schedule) cls.schedule = schedule;

  // Update course details
  const course = await Course.findById(cls.courseId);
  if (course) {
    if (courseCode) course.courseCode = courseCode.trim().toUpperCase();
    if (title) course.title = title.trim();
    if (department) course.department = department.trim();
    if (credits) course.credits = Number(credits);
    if (description !== undefined) course.description = description.trim();
    await course.save();
  }

  await cls.save();
  await Promise.all([
    synchronizeUserGroups(req.user._id),
    synchronizeClassStudentGroups(cls),
  ]);

  res.status(200).json({
    status: "success",
    data: {
      class: cls,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/teacher/classes/:classId
// ─────────────────────────────────────────────────────────────────────────────
export const deleteTeacherClass = catchAsync(async (req, res) => {
  const teacherId = await getTeacherId(req);
  const { classId } = req.params;

  const assignedClass = await Class.findOne({ _id: classId, teacherId });
  if (!assignedClass) {
    throw new AppError("Class not found or you do not have permission", 404);
  }
  const studentsToSync = await UniversityStudent.find({
    $or: [
      { classes: classId },
      { _id: { $in: assignedClass.students || [] } },
    ],
  }).select("userId registryId").lean();
  const cls = await Class.findOneAndDelete({ _id: classId, teacherId });
  if (!cls) {
    throw new AppError("Class not found or you do not have permission", 404);
  }

  // Also remove this class from student profiles (optional but good database hygiene)
  await UniversityStudent.updateMany(
    { classes: classId },
    { $pull: { classes: classId } }
  );
  const userIds = studentsToSync.map((student) => student.userId).filter(Boolean);
  const registryIds = studentsToSync.map((student) => student.registryId).filter(Boolean);
  const students = userIds.length || registryIds.length
    ? await User.find({
      role: "student",
      $or: [
        ...(userIds.length ? [{ _id: { $in: userIds } }] : []),
        ...(registryIds.length ? [{ registryId: { $in: registryIds } }] : []),
      ],
    })
    : [];
  await Promise.all([
    synchronizeUserGroups(req.user._id),
    ...students.map((student) => ensureUserGroups(student)),
  ]);

  res.status(200).json({
    status: "success",
    message: "Class deleted successfully",
  });
});