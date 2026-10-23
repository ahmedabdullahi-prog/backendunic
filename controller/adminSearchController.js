import mongoose from "mongoose";
import Book from "../model/Book.js";
import BookReservation from "../model/BookReservation.js";
import Borrow from "../model/Borrow.js";
import Class from "../model/class.js";
import Course from "../model/course.js";
import Department from "../model/Department.js";
import Exam from "../model/Exam.js";
import Reservation from "../model/Reservation.js";
import Registry from "../model/Registry.js";
import Seat from "../model/Seat.js";
import Submission from "../model/Submission.js";
import User from "../model/User.js";
import UniversityStudent from "../model/UniversityStudent.js";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const mapUserResult = (user) => ({
  id: user._id,
  label: user.fullName || user.name,
  description: [user.email, user.universityId].filter(Boolean).join(" · "),
  href: `/admin/users/${user._id}`,
});

export const searchAdminData = async (req, res, next) => {
  try {
    const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    if (query.length < 2) return res.json({ categories: [] });

    const expression = new RegExp(escapeRegex(query), "i");
    const userMatch = {
      $or: [
        { name: expression },
        { fullName: expression },
        { displayName: expression },
        { email: expression },
        { universityId: expression },
        { department: expression },
      ],
    };

    const [
      students,
      staff,
      registryStudents,
      registryStaff,
      books,
      matchingUsers,
      matchingBooks,
      seats,
      courses,
      departments,
      classes,
      exams,
    ] = await Promise.all([
      User.find({ ...userMatch, role: "student" })
        .select("_id name fullName email universityId")
        .limit(5)
        .lean(),
      User.find({ ...userMatch, role: { $in: ["teacher", "librarian"] } })
        .select("_id name fullName email universityId")
        .limit(5)
        .lean(),
      Registry.find({ role: "student", isClaimed: false, $or: [{ fullName: expression }, { universityId: expression }, { department: expression }] })
        .select("_id fullName universityId department status")
        .limit(5)
        .lean(),
      Registry.find({ role: "teacher", isClaimed: false, $or: [{ fullName: expression }, { universityId: expression }, { department: expression }] })
        .select("_id fullName universityId department status")
        .limit(5)
        .lean(),
      Book.find({
        $or: [{ title: expression }, { author: expression }, { isbn: expression }, { category: expression }],
      })
        .select("_id title author isbn category")
        .limit(5)
        .lean(),
      User.find(userMatch).select("_id").limit(50).lean(),
      Book.find({ $or: [{ title: expression }, { author: expression }, { isbn: expression }] })
        .select("_id")
        .limit(50)
        .lean(),
      Seat.find({ $or: [{ seatNumber: expression }, { zone: expression }] }).select("_id").limit(50).lean(),
      Course.find({
        $or: [{ title: expression }, { courseCode: expression }, { department: expression }],
      }).select("_id title courseCode department semester credits status").limit(5).lean(),
      Department.find({
        $or: [{ name: expression }, { code: expression }],
      }).select("_id name code").limit(5).lean(),
      Class.find({
        $or: [{ classCode: expression }, { academicYear: expression }, { section: expression }],
      }).select("_id classCode academicYear section semester").limit(5).lean(),
      Exam.find({ title: expression }).select("_id title status availableFrom availableUntil").limit(5).lean(),
    ]);

    const userIds = matchingUsers.map((user) => user._id);
    const bookIds = matchingBooks.map((book) => book._id);
    const seatIds = seats.map((seat) => seat._id);
    const examIds = exams.map((exam) => exam._id);

    const [borrows, bookReservations, seatReservations, academicRecords, results] = await Promise.all([
      Borrow.find({
        $or: [
          { borrower: { $in: userIds } },
          { book: { $in: bookIds } },
        ],
      })
        .sort({ updatedAt: -1 })
        .limit(5)
        .populate("book", "title")
        .populate("borrower", "name fullName email")
        .lean(),
      BookReservation.find({
        $or: [{ user: { $in: userIds } }, { book: { $in: bookIds } }],
      })
        .sort({ updatedAt: -1 })
        .limit(5)
        .populate("book", "title")
        .populate("user", "name fullName email")
        .lean(),
      Reservation.find({
        $or: [{ user: { $in: userIds } }, { seat: { $in: seatIds } }],
      })
        .sort({ updatedAt: -1 })
        .limit(5)
        .populate("seat", "seatNumber zone")
        .populate("user", "name fullName email")
        .lean(),
      UniversityStudent.find({ userId: { $in: userIds } })
        .populate("userId", "name fullName universityId")
        .select("_id userId gpa totalCredits")
        .limit(5)
        .lean(),
      Submission.find({
        $or: [{ studentId: { $in: userIds } }, { examId: { $in: examIds } }],
      })
        .populate("studentId", "name fullName universityId")
        .populate("examId", "title")
        .select("_id studentId examId status totalScore totalMaxMarks resultsVisible")
        .sort({ updatedAt: -1 })
        .limit(5)
        .lean(),
    ]);

    const categories = [
      {
        name: "Students",
        items: [
          ...students.map(mapUserResult),
          ...registryStudents.map((student) => ({
            id: student._id,
            label: student.fullName,
            description: [student.universityId, student.department].filter(Boolean).join(" · "),
            href: "/admin/university-registry",
          })),
        ].slice(0, 5),
      },
      {
        name: "Teachers & staff",
        items: [
          ...staff.map(mapUserResult),
          ...registryStaff.map((teacher) => ({
            id: teacher._id,
            label: teacher.fullName,
            description: [teacher.universityId, teacher.department].filter(Boolean).join(" · "),
            href: "/admin/university-registry",
          })),
        ].slice(0, 5),
      },
      {
        name: "Books",
        items: books.map((book) => ({
          id: book._id,
          label: book.title,
          description: [book.author, book.isbn, book.category].filter(Boolean).join(" · "),
          href: "/admin/books",
        })),
      },
      {
        name: "Courses",
        items: courses.map((course) => ({
          id: course._id,
          label: `${course.courseCode} — ${course.title}`,
          description: [course.department, `Semester ${course.semester}`, `${course.credits} credits`].filter(Boolean).join(" · "),
          href: `/admin/search/courses/${course._id}`,
        })),
      },
      {
        name: "Departments",
        items: departments.map((department) => ({
          id: department._id,
          label: department.name,
          description: department.code || "",
          href: `/admin/search/departments/${department._id}`,
        })),
      },
      {
        name: "Classes",
        items: classes.map((classRecord) => ({
          id: classRecord._id,
          label: classRecord.classCode,
          description: [classRecord.academicYear, `Semester ${classRecord.semester}`, `Section ${classRecord.section}`].filter(Boolean).join(" · "),
          href: `/admin/search/classes/${classRecord._id}`,
        })),
      },
      {
        name: "Exams",
        items: exams.map((exam) => ({
          id: exam._id,
          label: exam.title,
          description: exam.status,
          href: `/admin/search/exams/${exam._id}`,
        })),
      },
      {
        name: "Academic records",
        items: academicRecords.filter((record) => record.userId).map((record) => ({
          id: record._id,
          label: record.userId.fullName || record.userId.name,
          description: [`GPA ${record.gpa}`, `${record.totalCredits} credits`].join(" · "),
          href: `/admin/search/academic-records/${record._id}`,
        })),
      },
      {
        name: "Exam results",
        items: results.filter((result) => result.studentId && result.examId).map((result) => ({
          id: result._id,
          label: result.examId.title,
          description: [
            result.studentId.fullName || result.studentId.name,
            result.status,
            result.resultsVisible ? `${result.totalScore}/${result.totalMaxMarks}` : null,
          ].filter(Boolean).join(" · "),
          href: `/admin/search/results/${result._id}`,
        })),
      },
      {
        name: "Borrowing",
        items: borrows.map((borrow) => ({
          id: borrow._id,
          label: borrow.book?.title || "Borrow record",
          description: [borrow.borrower?.fullName || borrow.borrower?.name, borrow.status].filter(Boolean).join(" · "),
          href: "/admin/books/borrowing",
        })),
      },
      {
        name: "Reservations",
        items: [
          ...bookReservations.map((reservation) => ({
            id: reservation._id,
            label: reservation.book?.title || "Book reservation",
            description: [reservation.user?.fullName || reservation.user?.name, reservation.status].filter(Boolean).join(" · "),
            href: "/admin/books/borrowing",
          })),
          ...seatReservations.map((reservation) => ({
            id: reservation._id,
            label: reservation.seat?.seatNumber || "Seat reservation",
            description: [
              reservation.user?.fullName || reservation.user?.name,
              reservation.status,
              reservation.seat?.zone,
            ].filter(Boolean).join(" · "),
            href: "/admin/reservations",
          })),
        ].slice(0, 5),
      },
    ].filter((category) => category.items.length > 0);

    return res.json({ categories });
  } catch (error) {
    return next(error);
  }
};

const detailResponse = (category, title, fields) => ({
  category,
  title,
  fields: Object.entries(fields).map(([label, value]) => ({
    label,
    value: value === null || value === undefined || value === "" ? "—" : String(value),
  })),
});

export const getAdminSearchDetail = async (req, res, next) => {
  try {
    const { type, id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: "Invalid record ID" });

    let result;
    if (type === "courses") {
      const course = await Course.findById(id).select("title courseCode description department credits semester status").lean();
      if (course) result = detailResponse("Course", course.title, {
        "Course code": course.courseCode,
        Department: course.department,
        Credits: course.credits,
        Semester: course.semester,
        Status: course.status,
        Description: course.description,
      });
    } else if (type === "departments") {
      const department = await Department.findById(id).select("name code").lean();
      if (department) result = detailResponse("Department", department.name, { Code: department.code });
    } else if (type === "classes") {
      const classRecord = await Class.findById(id)
        .populate("courseId", "title courseCode department")
        .populate("teacherId", "name fullName")
        .select("classCode academicYear section semester room maxStudents students status courseId teacherId")
        .lean();
      if (classRecord) result = detailResponse("Class", classRecord.classCode, {
        Course: classRecord.courseId?.title,
        "Course code": classRecord.courseId?.courseCode,
        Teacher: classRecord.teacherId?.fullName || classRecord.teacherId?.name,
        "Academic year": classRecord.academicYear,
        Semester: classRecord.semester,
        Section: classRecord.section,
        Room: classRecord.room,
        "Enrolled students": classRecord.students?.length ?? 0,
        "Maximum students": classRecord.maxStudents,
        Status: classRecord.status,
      });
    } else if (type === "exams") {
      const exam = await Exam.findById(id)
        .populate("classId", "classCode")
        .populate("teacherId", "name fullName")
        .select("title status availableFrom availableUntil timeLimit classId teacherId")
        .lean();
      if (exam) result = detailResponse("Exam", exam.title, {
        Status: exam.status,
        Class: exam.classId?.classCode,
        Teacher: exam.teacherId?.fullName || exam.teacherId?.name,
        "Available from": exam.availableFrom?.toISOString(),
        "Available until": exam.availableUntil?.toISOString(),
        "Time limit (minutes)": exam.timeLimit,
      });
    } else if (type === "academic-records") {
      const record = await UniversityStudent.findById(id)
        .populate("userId", "name fullName universityId")
        .populate("enrolledCourses", "courseCode title")
        .select("userId gpa totalCredits enrolledCourses")
        .lean();
      if (record) result = detailResponse("Academic record", record.userId?.fullName || record.userId?.name, {
        "University ID": record.userId?.universityId,
        GPA: record.gpa,
        "Total credits": record.totalCredits,
        "Enrolled courses": record.enrolledCourses?.map((course) => `${course.courseCode} — ${course.title}`).join(", "),
      });
    } else if (type === "results") {
      const submission = await Submission.findById(id)
        .populate("studentId", "name fullName universityId")
        .populate("examId", "title")
        .select("studentId examId status totalScore totalMaxMarks resultsVisible submittedAt")
        .lean();
      if (submission?.studentId && submission.examId) {
        result = detailResponse("Exam result", submission.examId.title, {
          Student: submission.studentId.fullName || submission.studentId.name,
          "University ID": submission.studentId.universityId,
          Status: submission.status,
          Score: submission.resultsVisible ? `${submission.totalScore}/${submission.totalMaxMarks}` : "Not published",
          Submitted: submission.submittedAt?.toISOString(),
        });
      }
    }

    if (!result) return res.status(404).json({ message: "Record not found" });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
};
