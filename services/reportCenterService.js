import mongoose from "mongoose";
import { DateTime } from "luxon";
import ActivityLog from "../model/ActivityLog.js";
import AuditLog from "../model/AuditLog.js";
import Book from "../model/Book.js";
import BookView from "../model/BookView.js";
import Borrow from "../model/Borrow.js";
import ChatMessage from "../model/ChatMessage.js";
import Class from "../model/class.js";
import Conversation from "../model/Conversation.js";
import Course from "../model/course.js";
import Department from "../model/Department.js";
import Exam from "../model/Exam.js";
import ExamLaunchToken from "../model/ExamLaunchToken.js";
import Group from "../model/Group.js";
import GroupPost from "../model/GroupPost.js";
import Meeting from "../model/Meeting.js";
import Post from "../model/Post.js";
import ReadingProgress from "../model/ReadingProgress.js";
import Registry from "../model/Registry.js";
import Reservation from "../model/Reservation.js";
import Roadmap from "../model/Roadmap.js";
import Seat from "../model/Seat.js";
import Submission from "../model/Submission.js";
import Teacher from "../model/Teacher.js";
import User from "../model/User.js";
import { OFFICIAL_TIME_ZONE } from "../utils/officialtime.js";

const DATE_FORMAT = "yyyy-MM-dd";
const ALLOWED_PERIODS = new Set([
  "today",
  "yesterday",
  "last7d",
  "last30d",
  "last90d",
  "thisMonth",
  "previousMonth",
  "custom",
]);

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parseDate = (value, label) => {
  const parsed = DateTime.fromISO(String(value), { zone: OFFICIAL_TIME_ZONE });
  if (!parsed.isValid || parsed.toFormat(DATE_FORMAT) !== String(value)) {
    throw badRequest(`Invalid ${label}; use YYYY-MM-DD.`);
  }
  return parsed;
};

export const resolveReportRange = (query = {}, now = DateTime.now().setZone(OFFICIAL_TIME_ZONE)) => {
  const period = String(query.period || "last30d");
  if (!ALLOWED_PERIODS.has(period)) {
    throw badRequest(`Invalid period. Use one of: ${[...ALLOWED_PERIODS].join(", ")}.`);
  }

  let start;
  let end;
  if (period === "custom") {
    if (!query.startDate || !query.endDate) {
      throw badRequest("Custom reports require startDate and endDate.");
    }
    start = parseDate(query.startDate, "startDate").startOf("day");
    end = parseDate(query.endDate, "endDate").endOf("day");
    if (end < start) throw badRequest("endDate must be on or after startDate.");
    if (end.diff(start, "days").days > 366) throw badRequest("Date ranges cannot exceed 367 days.");
  } else if (period === "today") {
    start = now.startOf("day");
    end = now.endOf("day");
  } else if (period === "yesterday") {
    start = now.minus({ days: 1 }).startOf("day");
    end = start.endOf("day");
  } else if (period === "last7d" || period === "last30d" || period === "last90d") {
    const days = Number(period.slice(4, -1));
    start = now.startOf("day").minus({ days: days - 1 });
    end = now.endOf("day");
  } else if (period === "thisMonth") {
    start = now.startOf("month");
    end = now.endOf("month");
  } else {
    start = now.minus({ months: 1 }).startOf("month");
    end = now.minus({ months: 1 }).endOf("month");
  }

  const durationDays = Math.floor(end.diff(start, "days").days) + 1;
  const previousEnd = start.minus({ milliseconds: 1 });
  const previousStart = previousEnd.minus({ days: durationDays }).plus({ milliseconds: 1 });
  return {
    period,
    start: start.toJSDate(),
    end: end.toJSDate(),
    previousStart: previousStart.toJSDate(),
    previousEnd: previousEnd.toJSDate(),
    label: `${start.toFormat("LLL d, yyyy")} – ${end.toFormat("LLL d, yyyy")}`,
  };
};

const normalizeFilters = async (query = {}) => {
  const filters = {};
  if (query.department != null && String(query.department).trim()) {
    filters.department = String(query.department).trim().slice(0, 100);
  }
  if (query.course != null && String(query.course).trim()) {
    const course = String(query.course).trim();
    if (!mongoose.isValidObjectId(course)) throw badRequest("Invalid course filter.");
    filters.course = new mongoose.Types.ObjectId(course);
  }
  if (query.semester != null && String(query.semester).trim()) {
    const semester = Number(query.semester);
    if (!Number.isInteger(semester) || semester < 1 || semester > 20) {
      throw badRequest("Semester must be an integer between 1 and 20.");
    }
    filters.semester = semester;
  }
  if (query.academicYear != null && String(query.academicYear).trim()) {
    const academicYear = String(query.academicYear).trim();
    if (!/^\d{4}-\d{4}$/.test(academicYear)) throw badRequest("Academic year must use YYYY-YYYY.");
    filters.academicYear = academicYear;
  }

  if (filters.department) {
    filters.departmentCourseIds = await Course.find({ department: filters.department }).distinct("_id");
    filters.departmentRegistryIds = await Registry.find({ department: filters.department }).distinct("_id");
  }
  return filters;
};

const countAsOf = (Model, date, filter = {}) =>
  Model.countDocuments({ ...filter, createdAt: { $lte: date } });

const percentageChange = (current, previous) => {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
};

const metricWithComparison = (current, previous) => ({
  value: current,
  previousValue: previous,
  changePercent: percentageChange(current, previous),
});

const getEnrollmentByDepartment = async (filters) => {
  const data = await Registry.aggregate([
    { $match: { role: "student", ...(filters.department ? { department: filters.department } : {}) } },
    { $group: { _id: "$department", students: { $sum: 1 } } },
    { $sort: { students: -1, _id: 1 } },
  ]);
  const userRegistryIds = filters.departmentRegistryIds;
  const registeredAccounts = await User.countDocuments({
    role: "student",
    ...(filters.department ? {
      $or: [
        { department: filters.department },
        ...(userRegistryIds?.length ? [{ registryId: { $in: userRegistryIds } }] : []),
      ],
    } : {}),
  });
  return {
    registeredAccounts,
    byDepartment: data.map(({ _id, students }) => ({ department: _id || "Unspecified", students })),
  };
};

const classFilters = (filters) => {
  const match = {};
  const courseIds = filters.course
    ? [filters.course]
    : filters.departmentCourseIds;
  if (courseIds) match.courseId = { $in: courseIds };
  if (filters.semester) match.semester = filters.semester;
  if (filters.academicYear) match.academicYear = filters.academicYear;
  return match;
};

const getAcademicReports = async (range, filters) => {
  const courseFilter = {
    ...(filters.course ? { _id: filters.course } : {}),
    ...(filters.department ? { department: filters.department } : {}),
    ...(filters.semester ? { semester: filters.semester } : {}),
  };
  const [
    enrollment,
    courseCount,
    departmentCount,
    teacherCount,
    teacherByDepartment,
    classSummary,
    courseEnrollment,
    registrationTrend,
    roadmapProgress,
  ] = await Promise.all([
    getEnrollmentByDepartment(filters),
    Course.countDocuments(courseFilter),
    Department.countDocuments(filters.department ? { name: filters.department } : {}),
    Teacher.countDocuments(filters.department
      ? { registryId: { $in: filters.departmentRegistryIds || [] } }
      : {}),
    Registry.aggregate([
      { $match: { role: "teacher", ...(filters.department ? { department: filters.department } : {}) } },
      { $group: { _id: "$department", teachers: { $sum: 1 } } },
      { $sort: { teachers: -1, _id: 1 } },
    ]),
    Class.aggregate([
      { $match: classFilters(filters) },
      {
        $group: {
          _id: { semester: "$semester", academicYear: "$academicYear", status: "$status" },
          classes: { $sum: 1 },
          enrolledStudents: { $sum: { $size: { $ifNull: ["$students", []] } } },
        },
      },
      { $sort: { "_id.academicYear": -1, "_id.semester": 1 } },
    ]),
    Class.aggregate([
      { $match: classFilters(filters) },
      { $lookup: { from: "courses", localField: "courseId", foreignField: "_id", as: "course" } },
      { $unwind: { path: "$course", preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: {
            courseId: "$course._id",
            courseCode: "$course.courseCode",
            title: "$course.title",
            department: "$course.department",
          },
          classes: { $sum: 1 },
          enrolledStudents: { $sum: { $size: { $ifNull: ["$students", []] } } },
        },
      },
      { $sort: { enrolledStudents: -1, "_id.courseCode": 1 } },
      { $limit: 100 },
    ]),
    User.aggregate([
      {
        $match: {
          role: "student",
          createdAt: { $gte: range.start, $lte: range.end },
          ...(filters.department ? {
            $or: [
              { department: filters.department },
              ...(filters.departmentRegistryIds?.length
                ? [{ registryId: { $in: filters.departmentRegistryIds } }]
                : []),
            ],
          } : {}),
        },
      },
      {
        $group: {
          _id: { $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone: OFFICIAL_TIME_ZONE } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Roadmap.aggregate([
      { $match: filters.department ? { department: filters.department } : {} },
      { $unwind: "$progress" },
      {
        $project: {
          totalTopics: { $size: { $ifNull: ["$topics", []] } },
          completedTopics: { $size: { $ifNull: ["$progress.completedTopicIds", []] } },
        },
      },
      {
        $group: {
          _id: null,
          studentProgressRecords: { $sum: 1 },
          totalTopics: { $sum: "$totalTopics" },
          completedTopics: { $sum: "$completedTopics" },
        },
      },
    ]),
  ]);
  return {
    registeredStudentAccounts: enrollment.registeredAccounts,
    studentRegistryByDepartment: enrollment.byDepartment,
    courses: courseCount,
    departments: departmentCount,
    teacherRecords: teacherCount,
    teachersByDepartment: teacherByDepartment.map(({ _id, teachers }) => ({
      department: _id || "Unspecified",
      teachers,
    })),
    enrollmentByCourse: courseEnrollment.map((row) => ({
      courseCode: row._id.courseCode || "Uncatalogued",
      title: row._id.title || "Uncatalogued course",
      department: row._id.department || "Unspecified",
      classes: row.classes,
      enrolledStudents: row.enrolledStudents,
    })),
    studentRegistrationTrend: registrationTrend.map(({ _id, count }) => ({ date: _id, count })),
    classes: classSummary.map((row) => ({
      semester: row._id.semester,
      academicYear: row._id.academicYear,
      status: row._id.status,
      classCount: row.classes,
      enrolledStudents: row.enrolledStudents,
    })),
    roadmapProgress: roadmapProgress[0]
      ? {
        studentProgressRecords: roadmapProgress[0].studentProgressRecords,
        completionPercent: roadmapProgress[0].totalTopics
          ? Math.round((roadmapProgress[0].completedTopics / roadmapProgress[0].totalTopics) * 1000) / 10
          : 0,
      }
      : { studentProgressRecords: 0, completionPercent: 0 },
    completionStatistics: { available: false, reason: "Academic completion outcomes are not stored." },
  };
};

const getExamReports = async (range, filters) => {
  const teacherIds = filters.department
    ? await Teacher.find({ registryId: { $in: filters.departmentRegistryIds || [] } }).distinct("_id")
    : undefined;
  const classIds = filters.course || filters.semester || filters.academicYear || filters.department
    ? await Class.find({
      ...classFilters(filters),
      ...(teacherIds ? { teacherId: { $in: teacherIds } } : {}),
    }).distinct("_id")
    : undefined;
  const examMatch = classIds ? { classId: { $in: classIds } } : {};
  const examIds = await Exam.find(examMatch).distinct("_id");
  const [byStatus, submissions, examCreationCount, sebStats, gradeDistribution, examDistribution, teacherDistribution] = await Promise.all([
    Exam.aggregate([
    { $match: examMatch },
    { $group: { _id: "$status", count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
    ]),
    Submission.aggregate([
    { $match: { examId: { $in: examIds }, createdAt: { $gte: range.start, $lte: range.end } } },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          scoreCount: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ["$resultsVisible", true] }, { $gt: ["$totalMaxMarks", 0] }] },
                1,
                0,
              ],
            },
          },
          scorePercentTotal: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ["$resultsVisible", true] }, { $gt: ["$totalMaxMarks", 0] }] },
                { $multiply: [{ $divide: ["$totalScore", "$totalMaxMarks"] }, 100] },
                0,
              ],
            },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Exam.countDocuments({ ...examMatch, createdAt: { $gte: range.start, $lte: range.end } }),
    ExamLaunchToken.aggregate([
      { $match: { examId: { $in: examIds }, purpose: { $in: ["seb", "useb", "browser", "legacy"] }, createdAt: { $gte: range.start, $lte: range.end } } },
      {
        $group: {
            _id: {
              $cond: [
                { $in: ["$purpose", ["seb", "useb"]] },
                "seb",
                { $cond: [{ $eq: ["$purpose", "browser"] }, "normal_browser", "legacy_unclassified"] },
              ],
            },
          launches: { $sum: 1 },
          connected: { $sum: { $cond: [{ $ne: ["$connectedAt", null] }, 1, 0] } },
        },
      },
    ]),
    Submission.aggregate([
      {
        $match: {
          examId: { $in: examIds },
          resultsVisible: true,
          totalMaxMarks: { $gt: 0 },
          createdAt: { $gte: range.start, $lte: range.end },
        },
      },
      {
        $project: {
          percent: { $multiply: [{ $divide: ["$totalScore", "$totalMaxMarks"] }, 100] },
        },
      },
      {
        $bucket: {
          groupBy: "$percent",
          boundaries: [0, 50, 60, 70, 80, 90, 100.01],
          default: "outside-configured-bounds",
          output: { submissions: { $sum: 1 } },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Exam.aggregate([
      { $match: examMatch },
      { $lookup: { from: "classes", localField: "classId", foreignField: "_id", as: "class" } },
      { $unwind: { path: "$class", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: "courses", localField: "class.courseId", foreignField: "_id", as: "course" } },
      { $unwind: { path: "$course", preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: {
            courseCode: { $ifNull: ["$course.courseCode", "Unspecified"] },
            courseTitle: { $ifNull: ["$course.title", "Unspecified"] },
            department: { $ifNull: ["$course.department", "Unspecified"] },
          },
          exams: { $sum: 1 },
        },
      },
      { $sort: { exams: -1, "_id.courseCode": 1 } },
      { $limit: 100 },
    ]),
    Exam.aggregate([
      { $match: examMatch },
      { $lookup: { from: "classes", localField: "classId", foreignField: "_id", as: "class" } },
      { $unwind: { path: "$class", preserveNullAndEmptyArrays: true } },
      { $group: { _id: "$class.teacherId", exams: { $sum: 1 } } },
      { $lookup: { from: "teachers", localField: "_id", foreignField: "_id", as: "teacher" } },
      { $unwind: { path: "$teacher", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: "registries", localField: "teacher.registryId", foreignField: "_id", as: "registry" } },
      { $unwind: { path: "$registry", preserveNullAndEmptyArrays: true } },
      { $project: { _id: 0, teacher: { $ifNull: ["$registry.fullName", "Unspecified"] }, exams: 1 } },
      { $sort: { exams: -1, teacher: 1 } },
      { $limit: 100 },
    ]),
  ]);
  const total = examIds.length;
  const submissionCount = submissions.reduce((sum, item) => sum + item.count, 0);
  const scoreCount = submissions.reduce((sum, item) => sum + item.scoreCount, 0);
  const averageScore = scoreCount
    ? submissions.reduce((sum, item) => sum + item.scorePercentTotal, 0) / scoreCount
    : null;
  return {
    total,
    createdInPeriod: examCreationCount,
    byStatus: byStatus.map(({ _id, count }) => ({ status: _id, count })),
    byCourseAndDepartment: examDistribution.map(({ _id, exams }) => ({
      courseCode: _id.courseCode,
      course: _id.courseTitle,
      department: _id.department,
      exams,
    })),
    byTeacher: teacherDistribution,
    submissions: {
      total: submissionCount,
      byStatus: submissions.map(({ _id, count }) => ({ status: _id, count })),
      averagePublishedScorePercent: averageScore == null ? null : Math.round(averageScore * 10) / 10,
      scoreDistribution: gradeDistribution.map(({ _id, submissions: count }) => ({
        range: typeof _id === "number"
          ? (_id === 0 ? "0–<50%" : _id === 90 ? "90–100%" : `${_id}–<${_id + 10}%`)
          : _id,
        submissions: count,
      })),
      passRate: { available: false, reason: "No institution-wide passing threshold is configured." },
    },
    secureBrowserLaunches: sebStats.map(({ _id, launches, connected }) => ({
      mode: _id,
      launches,
      connected,
    })),
    verificationFailures: { available: false, reason: "SEB verification failures are not persisted." },
    cancelledExams: { available: false, reason: "The exam status model has no cancelled state." },
  };
};

const getLibraryReports = async (range) => {
  const [bookInventory, inventoryByCategory, borrowStatuses, borrowTrends, topBorrowedBooks, digitalBooks, digitalCategories, views, viewTrend, progress] = await Promise.all([
    Book.aggregate([
      { $match: { status: "active", format: { $in: ["physical", "both"] } } },
      {
        $group: {
          _id: null,
          titles: { $sum: 1 },
          totalCopies: { $sum: "$totalCopies" },
          availableCopies: { $sum: "$availableCopies" },
        },
      },
    ]),
    Book.aggregate([
      { $match: { status: "active", format: { $in: ["physical", "both"] } } },
      {
        $group: {
          _id: { $ifNull: ["$category", "Uncategorized"] },
          titles: { $sum: 1 },
          totalCopies: { $sum: "$totalCopies" },
          availableCopies: { $sum: "$availableCopies" },
        },
      },
      { $sort: { titles: -1, _id: 1 } },
    ]),
    Borrow.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Borrow.aggregate([
      { $match: { createdAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: { $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone: OFFICIAL_TIME_ZONE } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Borrow.aggregate([
      { $match: { createdAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: "$book", borrowCount: { $sum: 1 } } },
      { $sort: { borrowCount: -1 } },
      { $limit: 10 },
      { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "book" } },
      { $unwind: "$book" },
      { $project: { _id: 0, title: "$book.title", author: "$book.author", borrowCount: 1 } },
    ]),
    Book.countDocuments({ status: "active", format: { $in: ["ebook", "both"] }, "ebookFile.publicId": { $exists: true, $ne: "" } }),
    Book.aggregate([
      { $match: { status: "active", format: { $in: ["ebook", "both"] }, "ebookFile.publicId": { $exists: true, $ne: "" } } },
      { $group: { _id: { $ifNull: ["$category", "Uncategorized"] }, resources: { $sum: 1 } } },
      { $sort: { resources: -1, _id: 1 } },
    ]),
    BookView.aggregate([
      { $match: { viewedAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: "$book", views: { $sum: 1 }, activeReaders: { $addToSet: "$user" } } },
      { $sort: { views: -1 } },
      { $limit: 10 },
      { $lookup: { from: "books", localField: "_id", foreignField: "_id", as: "book" } },
      { $unwind: "$book" },
      { $project: { _id: 0, title: "$book.title", category: "$book.category", views: 1, activeReaders: { $size: "$activeReaders" } } },
    ]),
    BookView.aggregate([
      { $match: { viewedAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: { $dateToString: { date: "$viewedAt", format: "%Y-%m-%d", timezone: OFFICIAL_TIME_ZONE } }, recordedAccesses: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    ReadingProgress.aggregate([
      { $match: { lastReadAt: { $gte: range.start, $lte: range.end } } },
      {
        $group: {
          _id: null,
          activeReaders: { $addToSet: "$userId" },
          averagePercent: { $avg: "$percent" },
          completed: { $sum: { $cond: ["$completed", 1, 0] } },
          timeSpentSeconds: { $sum: "$timeSpent" },
        },
      },
    ]),
  ]);
  return {
    physicalInventory: bookInventory[0] || { titles: 0, totalCopies: 0, availableCopies: 0 },
    physicalInventoryByCategory: inventoryByCategory.map(({ _id, titles, totalCopies, availableCopies }) => ({
      category: _id,
      titles,
      totalCopies,
      availableCopies,
    })),
    damagedBooks: { available: false, reason: "Book damage status is not stored." },
    borrowing: Object.fromEntries(borrowStatuses.map(({ _id, count }) => [_id, count])),
    borrowingTrend: borrowTrends.map(({ _id, count }) => ({ date: _id, count })),
    mostBorrowedBooks: topBorrowedBooks,
    digitalBooks,
    digitalBooksByCategory: digitalCategories.map(({ _id, resources }) => ({ category: _id, resources })),
    mostViewedResources: views,
    resourceAccessTrend: viewTrend.map(({ _id, recordedAccesses }) => ({ date: _id, count: recordedAccesses })),
    resourceDepartmentUsage: { available: false, reason: "Digital resources are not linked to departments or courses." },
    readingProgress: progress[0]
      ? {
        activeReaders: progress[0].activeReaders.length,
        averagePercent: Math.round(progress[0].averagePercent * 10) / 10,
        completed: progress[0].completed,
        timeSpentSeconds: progress[0].timeSpentSeconds,
      }
      : { activeReaders: 0, averagePercent: null, completed: 0, timeSpentSeconds: 0 },
  };
};

const getReservationReports = async (range) => {
  const [statusCounts, reservationsOverTime, topSeats, peakHours, totalSeats] = await Promise.all([
    Reservation.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Reservation.aggregate([
      { $match: { createdAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: { $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone: OFFICIAL_TIME_ZONE } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Reservation.aggregate([
      { $match: { createdAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: "$seat", reservations: { $sum: 1 } } },
      { $sort: { reservations: -1 } },
      { $limit: 10 },
      { $lookup: { from: "seats", localField: "_id", foreignField: "_id", as: "seat" } },
      { $unwind: "$seat" },
      { $project: { _id: 0, seatNumber: "$seat.seatNumber", reservations: 1 } },
    ]),
    Reservation.aggregate([
      { $match: { createdAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: { $hour: { date: "$startTime", timezone: OFFICIAL_TIME_ZONE } }, reservations: { $sum: 1 } } },
      { $sort: { reservations: -1 } },
      { $limit: 5 },
    ]),
    Seat.countDocuments({ isActive: true }),
  ]);
  const statuses = Object.fromEntries(statusCounts.map(({ _id, count }) => [_id, count]));
  const now = new Date();
  const currentlyOccupiedSeats = await Reservation.countDocuments({
    status: "active",
    startTime: { $lte: now },
    endTime: { $gt: now },
  });
  return {
    statuses,
    activeReservations: currentlyOccupiedSeats,
    pendingReservations: statuses.pending || 0,
    currentlyOccupiedSeats,
    activeSeats: totalSeats,
    seatUtilizationPercent: totalSeats
      ? Math.round((currentlyOccupiedSeats / totalSeats) * 1000) / 10
      : 0,
    reservationsOverTime: reservationsOverTime.map(({ _id, count }) => ({ date: _id, count })),
    mostUsedSeats: topSeats,
    peakHours: peakHours.map(({ _id, reservations }) => ({ hour: _id, reservations })),
    expiredReservations: { available: false, reason: "Expired is not a stored reservation status." },
  };
};

const getCollaborationReports = async (range) => {
  const [meetingStats, groupStats, postCount, communityPosts, postCommentStats, groupCommentCount, privateConversations, activePrivateConversations, messagesInPeriod] = await Promise.all([
    Meeting.aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: { $sum: { $cond: ["$isActive", 1, 0] } },
          completed: { $sum: { $cond: [{ $ne: ["$endedAt", null] }, 1, 0] } },
          attendance: { $sum: { $size: { $ifNull: ["$attendanceLog", []] } } },
          totalDurationSeconds: { $sum: { $sum: "$attendanceLog.totalDurationSeconds" } },
        },
      },
    ]),
    Group.aggregate([
      { $group: { _id: "$type", groups: { $sum: 1 }, members: { $sum: { $size: { $ifNull: ["$members", []] } } } } },
      { $sort: { groups: -1 } },
    ]),
    GroupPost.countDocuments({ createdAt: { $gte: range.start, $lte: range.end } }),
    Post.countDocuments({ createdAt: { $gte: range.start, $lte: range.end }, status: { $ne: "deleted" } }),
    Post.aggregate([
      { $unwind: "$comments" },
      { $match: { "comments.createdAt": { $gte: range.start, $lte: range.end }, "comments.status": { $ne: "deleted" } } },
      {
        $group: {
          _id: { $cond: [{ $ne: ["$comments.parentComment", null] }, "replies", "comments"] },
          count: { $sum: 1 },
        },
      },
    ]),
    GroupPost.aggregate([
      { $unwind: "$comments" },
      { $match: { "comments.createdAt": { $gte: range.start, $lte: range.end } } },
      { $count: "count" },
    ]),
    Conversation.countDocuments({ type: "private" }),
    Conversation.countDocuments({ type: "private", lastMessageAt: { $gte: range.start, $lte: range.end } }),
    ChatMessage.aggregate([
      { $match: { createdAt: { $gte: range.start, $lte: range.end } } },
      { $lookup: { from: "conversations", localField: "conversation", foreignField: "_id", as: "conversation" } },
      { $unwind: "$conversation" },
      { $group: { _id: "$conversation.type", messages: { $sum: 1 } } },
    ]),
  ]);
  const [meetingsCreated, groupsCreated] = await Promise.all([
    Meeting.countDocuments({ createdAt: { $gte: range.start, $lte: range.end } }),
    Group.countDocuments({ createdAt: { $gte: range.start, $lte: range.end } }),
  ]);
  const meeting = meetingStats[0] || { total: 0, active: 0, completed: 0, attendance: 0, totalDurationSeconds: 0 };
  const privateMessages = messagesInPeriod.find(({ _id }) => _id === "private")?.messages || 0;
  return {
    meetings: {
      total: meeting.total,
      active: meeting.active,
      completed: meeting.completed,
      createdInPeriod: meetingsCreated,
      attendanceRecords: meeting.attendance,
      recordedParticipantDurationSeconds: meeting.totalDurationSeconds,
    },
    groups: {
      total: groupStats.reduce((sum, row) => sum + row.groups, 0),
      membershipRecords: groupStats.reduce((sum, row) => sum + row.members, 0),
      byType: groupStats.map(({ _id, groups, members }) => ({ type: _id, groups, members })),
      createdInPeriod: groupsCreated,
      activeGroups: { available: false, reason: "Groups do not have a persisted active/inactive status." },
    },
    community: {
      postsCreated: communityPosts,
      groupPostsCreated: postCount,
      comments: postCommentStats.find(({ _id }) => _id === "comments")?.count || 0,
      replies: postCommentStats.find(({ _id }) => _id === "replies")?.count || 0,
      groupPostComments: groupCommentCount[0]?.count || 0,
    },
    privateChat: {
      conversations: privateConversations,
      activeConversationsInPeriod: activePrivateConversations,
      messagesInPeriod: privateMessages,
      messageActivityByConversationType: messagesInPeriod.map(({ _id, messages }) => ({ type: _id, messages })),
      contentExposed: false,
    },
    technicalFailures: { available: false, reason: "Meeting connection failures are not persisted." },
  };
};

const buildReportCenterUncached = async (query = {}) => {
  const range = resolveReportRange(query);
  const filters = await normalizeFilters(query);
  const academicClassFilter = classFilters(filters);
  const scopedExamFilter = Object.keys(academicClassFilter).length
    ? { classId: { $in: await Class.find(academicClassFilter).distinct("_id") } }
    : {};
  const asOf = range.end;
  const userRoleFilters = filters.department
    ? {
      $or: [
        { department: filters.department },
        ...(filters.departmentRegistryIds?.length ? [{ registryId: { $in: filters.departmentRegistryIds } }] : []),
      ],
    }
    : {};
  const [
    studentCount,
    teacherCount,
    adminCount,
    activeAccounts,
    inactiveAccounts,
    pendingAccounts,
    newRegistrations,
    previousRegistrations,
    verifiedStudents,
    emailVerifiedStudents,
    pendingEmailVerifications,
    pendingVerifications,
    courseCount,
    examCount,
    physicalBooks,
    digitalBooks,
    reservationCount,
    meetingCount,
    groupCount,
    overallActivity,
    previousActivity,
    academics,
    exams,
    library,
    reservations,
    collaboration,
    auditEvents,
  ] = await Promise.all([
    countAsOf(User, asOf, { role: "student", ...userRoleFilters }),
    countAsOf(User, asOf, { role: "teacher", ...userRoleFilters }),
    countAsOf(User, asOf, { role: "admin" }),
    User.countDocuments({ accountStatus: "active", ...userRoleFilters }),
    User.countDocuments({ accountStatus: { $in: ["suspended", "banned"] }, ...userRoleFilters }),
    User.countDocuments({ accountStatus: "pending", ...userRoleFilters }),
    User.countDocuments({ role: { $in: ["student", "teacher", "admin", "librarian"] }, createdAt: { $gte: range.start, $lte: range.end }, ...userRoleFilters }),
    User.countDocuments({ role: { $in: ["student", "teacher", "admin", "librarian"] }, createdAt: { $gte: range.previousStart, $lte: range.previousEnd }, ...userRoleFilters }),
    User.countDocuments({ role: "student", isUniversityVerified: true, ...userRoleFilters }),
    User.countDocuments({ role: "student", emailVerified: true, ...userRoleFilters }),
    User.countDocuments({ role: "student", emailVerified: { $ne: true }, ...userRoleFilters }),
    User.countDocuments({ role: "student", isUniversityVerified: { $ne: true }, ...userRoleFilters }),
    countAsOf(Course, asOf, filters.department ? { department: filters.department } : {}),
    countAsOf(Exam, asOf, scopedExamFilter),
    Book.countDocuments({ format: { $in: ["physical", "both"] }, status: "active" }),
    Book.countDocuments({ format: { $in: ["ebook", "both"] }, status: "active", "ebookFile.publicId": { $exists: true, $ne: "" } }),
    countAsOf(Reservation, asOf),
    countAsOf(Meeting, asOf),
    countAsOf(Group, asOf),
    Promise.all([
      ActivityLog.countDocuments({ createdAt: { $gte: range.start, $lte: range.end } }),
      AuditLog.countDocuments({ createdAt: { $gte: range.start, $lte: range.end } }),
      Reservation.countDocuments({ createdAt: { $gte: range.start, $lte: range.end } }),
      Post.countDocuments({ createdAt: { $gte: range.start, $lte: range.end }, status: { $ne: "deleted" } }),
    ]).then((counts) => counts.reduce((sum, count) => sum + count, 0)),
    Promise.all([
      ActivityLog.countDocuments({ createdAt: { $gte: range.previousStart, $lte: range.previousEnd } }),
      AuditLog.countDocuments({ createdAt: { $gte: range.previousStart, $lte: range.previousEnd } }),
      Reservation.countDocuments({ createdAt: { $gte: range.previousStart, $lte: range.previousEnd } }),
      Post.countDocuments({ createdAt: { $gte: range.previousStart, $lte: range.previousEnd }, status: { $ne: "deleted" } }),
    ]).then((counts) => counts.reduce((sum, count) => sum + count, 0)),
    getAcademicReports(range, filters),
    getExamReports(range, filters),
    getLibraryReports(range),
    getReservationReports(range),
    getCollaborationReports(range),
    AuditLog.aggregate([
      { $match: { createdAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: "$action", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 20 },
    ]),
  ]);

  const [departmentCount, courseTotal, globalPhysicalBooks, globalDigitalBooks, totalReservations, totalMeetings, totalGroups, totalExams] =
    await Promise.all([
      countAsOf(Department, asOf),
      countAsOf(Course, asOf),
      countAsOf(Book, asOf, { status: "active", format: { $in: ["physical", "both"] } }),
      countAsOf(Book, asOf, { status: "active", format: { $in: ["ebook", "both"] }, "ebookFile.publicId": { $exists: true, $ne: "" } }),
      countAsOf(Reservation, asOf),
      countAsOf(Meeting, asOf),
      countAsOf(Group, asOf),
      countAsOf(Exam, asOf, scopedExamFilter),
    ]);
  const [departments, courses, semesters, academicYears] = await Promise.all([
    Department.find().select("name").sort({ name: 1 }).lean(),
    Course.find(filters.department ? { department: filters.department } : {})
      .select("courseCode title department")
      .sort({ courseCode: 1 })
      .limit(200)
      .lean(),
    Class.distinct("semester"),
    Class.distinct("academicYear"),
  ]);

  return {
    title: "University System Reports & Analytics Center",
    generatedAt: new Date(),
    timezone: OFFICIAL_TIME_ZONE,
    range: {
      period: range.period,
      label: range.label,
      start: range.start,
      end: range.end,
      previousStart: range.previousStart,
      previousEnd: range.previousEnd,
    },
    filters: {
      department: filters.department || null,
      course: filters.course?.toString() || null,
      semester: filters.semester || null,
      academicYear: filters.academicYear || null,
    },
    filterOptions: {
      departments: departments.map(({ name }) => name),
      courses: courses.map(({ _id, courseCode, title, department }) => ({
        id: String(_id),
        courseCode,
        title,
        department,
      })),
      semesters: semesters.filter(Number.isInteger).sort((a, b) => a - b),
      academicYears: academicYears.filter(Boolean).sort().reverse(),
      coursesTruncated: courses.length === 200,
    },
    overview: {
      students: metricWithComparison(studentCount, await countAsOf(User, range.previousEnd, { role: "student", ...userRoleFilters })),
      teachers: metricWithComparison(teacherCount, await countAsOf(User, range.previousEnd, { role: "teacher", ...userRoleFilters })),
      administrators: metricWithComparison(adminCount, await countAsOf(User, range.previousEnd, { role: "admin" })),
      departments: { value: departmentCount },
      courses: { value: filters.department ? courseCount : courseTotal },
      activeAccounts: { value: activeAccounts },
      inactiveAccounts: { value: inactiveAccounts },
      pendingAccounts: { value: pendingAccounts },
      newRegistrations: metricWithComparison(newRegistrations, previousRegistrations),
      verifiedStudents: { value: verifiedStudents },
      emailVerifiedStudents: { value: emailVerifiedStudents },
      pendingEmailVerifications: { value: pendingEmailVerifications },
      pendingStudentVerifications: { value: pendingVerifications },
      exams: metricWithComparison(examCount, totalExams),
      physicalBooks: { value: globalPhysicalBooks },
      digitalResources: { value: globalDigitalBooks },
      reservations: metricWithComparison(reservationCount, totalReservations),
      meetings: metricWithComparison(meetingCount, totalMeetings),
      groups: metricWithComparison(groupCount, totalGroups),
      platformActivity: metricWithComparison(overallActivity, previousActivity),
      lastUpdatedAt: new Date(),
    },
    sections: {
      academics,
      examinations: exams,
      library,
      reservations,
      eLibrary: library,
      collaboration,
      administration: {
        registrationsByRole: [
          { role: "student", count: studentCount },
          { role: "teacher", count: teacherCount },
          { role: "admin", count: adminCount },
        ],
        auditEvents: auditEvents.map(({ _id, count }) => ({ action: _id, count })),
        pendingStudentVerifications: pendingVerifications,
      },
      systemHealth: {
        currentHealth: {
          available: true,
          database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
          checkedAt: new Date(),
        },
        historicalAvailability: { available: false, reason: "No persistent uptime history is available." },
        apiResponseTimes: { available: false, reason: "API response-time metrics are not recorded." },
        httpErrorRates: { available: false, reason: "HTTP error metrics are not recorded." },
        databaseHistory: { available: false, reason: "Only point-in-time database connectivity can be checked." },
        backgroundJobs: { available: false, reason: "Background job history is not persisted." },
        emailDeliveryFailures: { available: false, reason: "Email delivery outcomes are not available as reportable records." },
        authenticationFailures: { available: false, reason: "Authentication failures are not persisted in an analytics log." },
        sebFailures: exams.verificationFailures,
      },
    },
    dataSources: [
      "User",
      "Registry",
      "Department",
      "Course",
      "Class",
      "Exam",
      "Submission (aggregated scores/status only)",
      "Book",
      "Borrow",
      "Reservation",
      "Seat",
      "Meeting (attendance aggregates only)",
      "Group",
      "Post",
      "ChatMessage (private chat counts only)",
      "AuditLog",
      "ActivityLog",
      "BookView",
      "ReadingProgress",
      "Roadmap",
    ],
    limitations: [
      "No program catalog, academic calendar, or authoritative semester/year presets are stored.",
      "Book damage, group active status, and resource-to-department relationships are not stored.",
      "Exam pass rates and cancellation counts are unavailable because no institution-wide grading threshold or cancelled exam state exists.",
      "Private chat content is never included; only aggregate conversation and message counts are returned.",
      "System performance, application error, job, and delivery telemetry is not persisted for historical reporting.",
      "Department/course filters only affect datasets that store a direct academic relationship.",
    ],
  };
};

const reportCache = new Map();
const REPORT_CACHE_TTL_MS = 30_000;

export const buildReportCenter = async (query = {}) => {
  const cacheKey = JSON.stringify(
    Object.entries(query)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => [key, String(value)]),
  );
  const cached = reportCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;
  if (cached) reportCache.delete(cacheKey);

  const promise = buildReportCenterUncached(query);
  reportCache.set(cacheKey, { promise, expiresAt: Date.now() + REPORT_CACHE_TTL_MS });
  if (reportCache.size > 100) reportCache.delete(reportCache.keys().next().value);
  try {
    return await promise;
  } catch (error) {
    reportCache.delete(cacheKey);
    throw error;
  }
};

export const listReportCenterRecords = async (query = {}) => {
  const category = String(query.category || "");
  const supported = new Set(["reservations", "borrowing", "examinations", "submissions", "meetings", "registrations", "groups"]);
  if (!supported.has(category)) {
    throw badRequest(`Invalid category. Use one of: ${[...supported].join(", ")}.`);
  }
  const page = Number(query.page || 1);
  const limit = Number(query.limit || 25);
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000) throw badRequest("Invalid page.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw badRequest("Limit must be between 1 and 100.");
  const range = resolveReportRange(query);
  const reportFilters = await normalizeFilters(query);
  const sortFields = {
    reservations: ["createdAt", "startTime", "endTime", "status"],
    borrowing: ["createdAt", "borrowedAt", "dueDate", "status"],
    examinations: ["createdAt", "title", "status", "availableFrom"],
    submissions: ["createdAt", "startedAt", "submittedAt", "status"],
    meetings: ["createdAt", "title", "scheduledAt"],
    registrations: ["createdAt", "name", "role", "accountStatus"],
    groups: ["createdAt", "name", "type"],
  };
  const sortBy = String(query.sortBy || "createdAt");
  const sortDir = String(query.sortDir || "desc");
  if (!sortFields[category].includes(sortBy)) throw badRequest(`Invalid sortBy for ${category}.`);
  if (!["asc", "desc"].includes(sortDir)) throw badRequest("sortDir must be asc or desc.");
  const sort = { [sortBy]: sortDir === "asc" ? 1 : -1, _id: sortDir === "asc" ? 1 : -1 };
  const search = String(query.search || "").trim().slice(0, 100);
  const regex = search ? new RegExp(escapeRegex(search), "i") : null;
  const dateFilter = { createdAt: { $gte: range.start, $lte: range.end } };
  const skip = (page - 1) * limit;
  const status = query.status == null ? "" : String(query.status);
  const scopedUserIds = reportFilters.department
    ? await User.find({
      $or: [
        { department: reportFilters.department },
        ...(reportFilters.departmentRegistryIds?.length
          ? [{ registryId: { $in: reportFilters.departmentRegistryIds } }]
          : []),
      ],
    }).distinct("_id")
    : undefined;
  const academicClassIds = reportFilters.course || reportFilters.semester || reportFilters.academicYear || reportFilters.department
    ? await Class.find(classFilters(reportFilters)).distinct("_id")
    : undefined;
  let data;
  let total;

  if (category === "reservations") {
    const validStatuses = ["pending", "active", "completed", "cancelled", "no_show"];
    if (status && !validStatuses.includes(status)) throw badRequest("Invalid reservation status.");
    const filter = {
      ...dateFilter,
      ...(status ? { status } : {}),
      ...(scopedUserIds ? { user: { $in: scopedUserIds } } : {}),
    };
    if (regex) {
      const [matchingUsers, matchingSeats] = await Promise.all([
        User.find({ $or: [{ fullName: regex }, { name: regex }, { universityId: regex }] }).distinct("_id"),
        Seat.find({ $or: [{ seatNumber: regex }, { section: regex }] }).distinct("_id"),
      ]);
      filter.$or = [
        { user: { $in: matchingUsers } },
        { seat: { $in: matchingSeats } },
      ];
    }
    [data, total] = await Promise.all([
      Reservation.find(filter)
        .select("status startTime endTime checkedInAt checkedOutAt createdAt user seat")
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .populate("user", "name fullName universityId")
        .populate("seat", "seatNumber section")
        .lean(),
      Reservation.countDocuments(filter),
    ]);
    data = data.map((record) => ({
      id: String(record._id),
      status: record.status,
      startTime: record.startTime,
      endTime: record.endTime,
      checkedInAt: record.checkedInAt || null,
      checkedOutAt: record.checkedOutAt || null,
      createdAt: record.createdAt,
      student: record.user ? {
        name: record.user.fullName || record.user.name,
        universityId: record.user.universityId || null,
      } : null,
      seat: record.seat ? { seatNumber: record.seat.seatNumber, section: record.seat.section || null } : null,
    }));
  } else if (category === "borrowing") {
    const validStatuses = ["active", "returned", "overdue", "lost"];
    if (status && !validStatuses.includes(status)) throw badRequest("Invalid borrowing status.");
    const filter = {
      ...dateFilter,
      ...(status ? { status } : {}),
      ...(scopedUserIds ? { borrower: { $in: scopedUserIds } } : {}),
    };
    if (regex) {
      const [matchingUsers, matchingBooks] = await Promise.all([
        User.find({ $or: [{ fullName: regex }, { name: regex }, { universityId: regex }] }).distinct("_id"),
        Book.find({ $or: [{ title: regex }, { author: regex }] }).distinct("_id"),
      ]);
      filter.$or = [
        { borrower: { $in: matchingUsers } },
        { book: { $in: matchingBooks } },
      ];
    }
    [data, total] = await Promise.all([
      Borrow.find(filter)
        .select("status borrowedAt dueDate returnedAt createdAt book borrower")
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .populate("book", "title author")
        .populate("borrower", "name fullName universityId")
        .lean(),
      Borrow.countDocuments(filter),
    ]);
    data = data.map((record) => ({
      id: String(record._id),
      status: record.status,
      borrowedAt: record.borrowedAt,
      dueDate: record.dueDate,
      returnedAt: record.returnedAt || null,
      createdAt: record.createdAt,
      book: record.book ? { title: record.book.title, author: record.book.author } : null,
      borrower: record.borrower ? {
        name: record.borrower.fullName || record.borrower.name,
        universityId: record.borrower.universityId || null,
      } : null,
    }));
  } else if (category === "examinations") {
    const validStatuses = Exam.STATUSES || [];
    if (status && !validStatuses.includes(status)) throw badRequest("Invalid exam status.");
    const filter = {
      ...dateFilter,
      ...(status ? { status } : {}),
      ...(academicClassIds ? { classId: { $in: academicClassIds } } : {}),
    };
    if (regex) filter.title = regex;
    [data, total] = await Promise.all([
      Exam.find(filter)
        .select("title status availableFrom availableUntil createdAt classId")
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .populate({
          path: "classId",
          select: "classCode semester academicYear courseId",
          populate: { path: "courseId", select: "courseCode title" },
        })
        .lean(),
      Exam.countDocuments(filter),
    ]);
    data = data.map((record) => ({
      id: String(record._id),
      title: record.title,
      status: record.status,
      availableFrom: record.availableFrom,
      availableUntil: record.availableUntil,
      createdAt: record.createdAt,
      class: record.classId ? {
        classCode: record.classId.classCode,
        semester: record.classId.semester,
        academicYear: record.classId.academicYear,
        course: record.classId.courseId ? {
          courseCode: record.classId.courseId.courseCode,
          title: record.classId.courseId.title,
        } : null,
      } : null,
    }));
  } else if (category === "submissions") {
    const validStatuses = ["in-progress", "submitted", "auto-graded", "manual-review", "graded", "published"];
    if (status && !validStatuses.includes(status)) throw badRequest("Invalid submission status.");
    const examIds = academicClassIds
      ? await Exam.find({ classId: { $in: academicClassIds } }).distinct("_id")
      : undefined;
    const filter = {
      ...dateFilter,
      ...(status ? { status } : {}),
      ...(examIds ? { examId: { $in: examIds } } : {}),
    };
    if (regex) {
      const [matchingUsers, matchingExams] = await Promise.all([
        User.find({ $or: [{ fullName: regex }, { name: regex }, { universityId: regex }] }).distinct("_id"),
        Exam.find({ title: regex }).distinct("_id"),
      ]);
      filter.$or = [
        { studentId: { $in: matchingUsers } },
        { examId: { $in: matchingExams } },
      ];
    }
    [data, total] = await Promise.all([
      Submission.find(filter)
        .select("status totalScore totalMaxMarks resultsVisible startedAt submittedAt createdAt studentId examId")
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .populate("studentId", "fullName name universityId")
        .populate("examId", "title")
        .lean(),
      Submission.countDocuments(filter),
    ]);
    data = data.map((record) => ({
      id: String(record._id),
      status: record.status,
      startedAt: record.startedAt,
      submittedAt: record.submittedAt || null,
      createdAt: record.createdAt,
      score: record.resultsVisible
        ? { total: record.totalScore, maximum: record.totalMaxMarks }
        : null,
      student: record.studentId ? {
        name: record.studentId.fullName || record.studentId.name,
        universityId: record.studentId.universityId || null,
      } : null,
      exam: record.examId ? { title: record.examId.title } : null,
    }));
  } else if (category === "meetings") {
    const filter = {
      ...dateFilter,
      ...(scopedUserIds ? { hostId: { $in: scopedUserIds } } : {}),
    };
    if (reportFilters.course) {
      const selectedCourse = await Course.findById(reportFilters.course).select("courseCode title").lean();
      filter.course = {
        $in: [selectedCourse?.courseCode, selectedCourse?.title].filter(Boolean),
      };
    }
    if (status && !["active", "completed"].includes(status)) throw badRequest("Invalid meeting status.");
    if (status === "active") filter.isActive = true;
    if (status === "completed") filter.endedAt = { $ne: null };
    if (regex) filter.title = regex;
    [data, total] = await Promise.all([
      Meeting.aggregate([
        { $match: filter },
        { $sort: sort },
        { $skip: skip },
        { $limit: limit },
        {
          $project: {
            title: 1,
            course: 1,
            scheduledAt: 1,
            endedAt: 1,
            isActive: 1,
            createdAt: 1,
            attendanceCount: { $size: { $ifNull: ["$attendanceLog", []] } },
            participantDurationSeconds: { $sum: "$attendanceLog.totalDurationSeconds" },
          },
        },
      ]),
      Meeting.countDocuments(filter),
    ]);
    data = data.map((record) => ({ ...record, id: String(record._id), _id: undefined }));
  } else if (category === "registrations") {
    const validRoles = ["student", "teacher", "admin", "librarian"];
    if (status && !validRoles.includes(status)) throw badRequest("Invalid user role.");
    const filter = {
      ...dateFilter,
      role: status ? status : { $in: validRoles },
    };
    const userClauses = [];
    if (reportFilters.department) {
      userClauses.push({
        $or: [
          { department: reportFilters.department },
          ...(reportFilters.departmentRegistryIds?.length
            ? [{ registryId: { $in: reportFilters.departmentRegistryIds } }]
            : []),
        ],
      });
    }
    if (regex) {
      userClauses.push({ $or: [
        { fullName: regex },
        { name: regex },
        { department: regex },
      ] });
    }
    if (userClauses.length) filter.$and = userClauses;
    [data, total] = await Promise.all([
      User.find(filter)
        .select("fullName name role department accountStatus isUniversityVerified createdAt")
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);
    data = data.map((record) => ({
      id: String(record._id),
      name: record.fullName || record.name,
      role: record.role,
      department: record.department || null,
      accountStatus: record.accountStatus,
      universityVerified: record.role === "student" ? Boolean(record.isUniversityVerified) : null,
      createdAt: record.createdAt,
    }));
  } else {
    const departmentDoc = reportFilters.department
      ? await Department.findOne({ name: reportFilters.department }).select("_id").lean()
      : null;
    const filter = {
      ...dateFilter,
      ...(reportFilters.department ? { departmentId: departmentDoc?._id ?? { $in: [] } } : {}),
      ...(reportFilters.course ? { courseId: reportFilters.course } : {}),
      ...(reportFilters.semester ? { semester: reportFilters.semester } : {}),
      ...(academicClassIds ? { classId: { $in: academicClassIds } } : {}),
    };
    if (status) {
      if (!["university", "department", "teacher_group", "course", "class", "semester"].includes(status)) {
        throw badRequest("Invalid group type.");
      }
      filter.type = status;
    }
    if (regex) filter.name = regex;
    [data, total] = await Promise.all([
      Group.aggregate([
        { $match: filter },
        { $sort: sort },
        { $skip: skip },
        { $limit: limit },
        {
          $project: {
            name: 1,
            type: 1,
            createdAt: 1,
            memberCount: { $size: { $ifNull: ["$members", []] } },
          },
        },
      ]),
      Group.countDocuments(filter),
    ]);
    data = data.map((record) => ({ ...record, id: String(record._id), _id: undefined }));
  }

  return {
    category,
    range: { period: range.period, label: range.label, start: range.start, end: range.end },
    data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
};

export const REPORT_CENTER_PERIODS = [...ALLOWED_PERIODS];
