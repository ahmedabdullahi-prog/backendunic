import mongoose from "mongoose";
import dotenv from "dotenv";
import Teacher from "./model/Teacher.js";
import Course from "./model/course.js";
import Class from "./model/class.js";
import Registry from "./model/Registry.js";
import User from "./model/User.js";
import UniversityStudent from "./model/UniversityStudent.js";

dotenv.config();

const MONGO_URI =
  process.env.DATABASEURL ||
  "mongodb://localhost:27017/E-LibraryTimeReservation";

const TEACHER_REGISTRY_ID = process.env.TEACHER_REGISTRY_ID?.trim();
const TEACHER_ID = process.env.TEACHER_ID?.trim();
const STUDENT_COUNT = Number(process.env.STUDENT_COUNT) || 24;
const STUDENT_SOURCE = process.env.STUDENT_SOURCE || "registry";
const STUDENT_PREFIX = process.env.STUDENT_PREFIX || "CS22S";
const DEFAULT_PASSWORD = "Password123";

const COURSES = [
  {
    courseCode: "SWE202",
    title: "Software Engineering",
    department: "Computer Science",
    credits: 4,
    semester: 2,
    description: "Software engineering principles, development life cycle, and team collaboration.",
  },
  {
    courseCode: "GD202",
    title: "Graphic Design",
    department: "Design",
    credits: 3,
    semester: 2,
    description: "Visual communication, design tools, and branding principles.",
  },
  {
    courseCode: "CYB202",
    title: "Cybersecurity",
    department: "Computer Science",
    credits: 4,
    semester: 3,
    description: "Security fundamentals, cyber defense, and threat mitigation strategies.",
  },
];

const CLASSES = [
  {
    classCode: "Cs22f",
    courseCode: "SWE202",
    semester: 2,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 301",
    maxStudents: 40,
    schedule: { day: "Monday", startTime: "09:00 AM", endTime: "10:30 AM" },
  },
  {
    classCode: "Css22o",
    courseCode: "GD202",
    semester: 2,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 302",
    maxStudents: 40,
    schedule: { day: "Wednesday", startTime: "11:00 AM", endTime: "12:30 PM" },
  },
  {
    classCode: "Cs22k",
    courseCode: "CYB202",
    semester: 3,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 303",
    maxStudents: 40,
    schedule: { day: "Friday", startTime: "02:00 PM", endTime: "03:30 PM" },
  },
];

const findTeacher = async () => {
  if (TEACHER_ID) {
    return Teacher.findById(TEACHER_ID);
  }

  if (TEACHER_REGISTRY_ID) {
    return Teacher.findOne({ registryId: TEACHER_REGISTRY_ID });
  }

  return null;
};

const createOrUpdateStudent = async (registryInput, index) => {
  let studentRegistry = null;

  if (registryInput._id) {
    studentRegistry = await Registry.findById(registryInput._id);
  } else if (registryInput.universityId) {
    studentRegistry = await Registry.findOne({
      universityId: String(registryInput.universityId).toUpperCase(),
    });
  }

  if (!studentRegistry) {
    studentRegistry = new Registry({
      universityId:
        String(registryInput.universityId || `${STUDENT_PREFIX}${String(index + 1).padStart(3, "0")}`).toUpperCase(),
      fullName: registryInput.fullName || `Student ${String(index + 1).padStart(3, "0")}`,
      role: "student",
      department: registryInput.department || "Computer Science",
      gender: registryInput.gender || (index % 2 === 0 ? "male" : "female"),
      semester: registryInput.semester || (index % 8) + 1,
      password: registryInput.password || DEFAULT_PASSWORD,
      isClaimed: false,
    });
  } else {
    studentRegistry.role = "student";
    studentRegistry.department = studentRegistry.department || "Computer Science";
    studentRegistry.gender = studentRegistry.gender || (index % 2 === 0 ? "male" : "female");
    studentRegistry.semester = studentRegistry.semester || (index % 8) + 1;
    studentRegistry.password = studentRegistry.password || DEFAULT_PASSWORD;
  }

  await studentRegistry.save();

  let user = await User.findOne({ registryId: studentRegistry._id }).select("+password");
  if (!user) {
    user = await User.create({
      name: studentRegistry.fullName || `Student ${studentRegistry.universityId}`,
      email:
        studentRegistry.email ||
        `${studentRegistry.universityId?.toLowerCase() || `student${index}`}@example.edu`,
      password: DEFAULT_PASSWORD,
      provider: "local",
      role: "student",
      status: "active",
      isVerified: true,
      emailVerified: true,
      isUniversityVerified: true,
      universityId: studentRegistry.universityId,
      registryId: studentRegistry._id,
      registryModel: "UniversityStudent",
    });
  }

  let student = await UniversityStudent.findOne({ registryId: studentRegistry._id });
  if (!student) {
    student = await UniversityStudent.create({
      registryId: studentRegistry._id,
      userId: user._id,
      classes: [],
      enrolledCourses: [],
    });
  }

  return student;
};

const getRegistryStudents = async (count) => {
  const students = [];

  if (STUDENT_SOURCE === "registry") {
    const registryStudents = await Registry.find({ role: "student" })
      .sort({ universityId: 1 })
      .limit(count)
      .lean();

    for (let i = 0; i < registryStudents.length; i += 1) {
      const student = await createOrUpdateStudent(registryStudents[i], i);
      if (student) students.push(student);
    }

    for (let i = registryStudents.length; i < count; i += 1) {
      const registry = {
        universityId: `${STUDENT_PREFIX}${String(i + 1).padStart(3, "0")}`,
        fullName: `Student ${String(i + 1).padStart(3, "0")}`,
      };
      const student = await createOrUpdateStudent(registry, i);
      if (student) students.push(student);
    }

    return students;
  }

  for (let i = 0; i < count; i += 1) {
    const registry = {
      universityId: `${STUDENT_PREFIX}${String(i + 1).padStart(3, "0")}`,
      fullName: `Student ${String(i + 1).padStart(3, "0")}`,
    };
    const student = await createOrUpdateStudent(registry, i);
    if (student) students.push(student);
  }

  return students;
};

const seed = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected to MongoDB:", MONGO_URI);

    const teacher = await findTeacher();
    if (!teacher) {
      throw new Error(
        "Teacher not found. Set TEACHER_REGISTRY_ID or TEACHER_ID and make sure the teacher exists."
      );
    }

    console.log(`Using teacher ${teacher._id} (registryId=${teacher.registryId})`);

    const createdCourses = [];
    for (const courseData of COURSES) {
      const course = await Course.findOneAndUpdate(
        { courseCode: courseData.courseCode },
        { $set: courseData },
        { returnDocument: "after", upsert: true }
      );
      createdCourses.push(course);
      console.log(`Course ready: ${course.courseCode} - ${course.title}`);
    }

    const createdClasses = [];
    for (const classData of CLASSES) {
      const course = createdCourses.find((c) => c.courseCode === classData.courseCode);
      if (!course) {
        throw new Error(`Course missing for class ${classData.classCode}`);
      }

      const cls = await Class.findOneAndUpdate(
        { classCode: classData.classCode },
        {
          $set: {
            classCode: classData.classCode,
            courseId: course._id,
            teacherId: teacher._id,
            semester: classData.semester,
            academicYear: classData.academicYear,
            section: classData.section,
            room: classData.room,
            maxStudents: classData.maxStudents,
            schedule: classData.schedule,
            status: "active",
          },
        },
        { returnDocument: "after", upsert: true }
      );

      createdClasses.push(cls);
      console.log(`Class ready: ${cls.classCode} for course ${course.courseCode}`);
    }

    teacher.courses = Array.from(
      new Set([...(teacher.courses || []), ...createdCourses.map((course) => course._id)])
    );
    teacher.classes = Array.from(
      new Set([...(teacher.classes || []), ...createdClasses.map((cls) => cls._id)])
    );
    await teacher.save();

    const studentRecords = await getRegistryStudents(STUDENT_COUNT);

    for (let i = 0; i < studentRecords.length; i += 1) {
      const cls = createdClasses[i % createdClasses.length];
      const student = studentRecords[i];

      if (!cls.students.some((id) => id.equals(student._id))) {
        cls.students.push(student._id);
      }
      if (!student.classes.some((id) => id.equals(cls._id))) {
        student.classes.push(cls._id);
      }
      if (!student.enrolledCourses.some((id) => id.equals(cls.courseId))) {
        student.enrolledCourses.push(cls.courseId);
      }

      await student.save();
    }

    for (const cls of createdClasses) {
      await cls.save();
      console.log(`Assigned students to class ${cls.classCode}.`);
    }

    console.log(`Updated teacher ${teacher._id}: ${teacher.courses.length} courses, ${teacher.classes.length} classes.`);
    console.log(`Added ${studentRecords.length} students and enrolled them in classes.`);
    console.log("Seed complete.");

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("Seed failed:", error.message || error);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
};

seed();
