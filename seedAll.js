import mongoose from "mongoose";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import Registry from "./model/Registry.js";
import User from "./model/User.js";
import UniversityStudent from "./model/UniversityStudent.js";
import Teacher from "./model/Teacher.js";
import Course from "./model/course.js";
import Class from "./model/class.js";

dotenv.config();

const MONGO_URI = process.env.DATABASEURL || "mongodb://localhost:27017/E-LibraryTimeReservation";
const DEFAULT_PASSWORD = "Password123";

const TEACHERS = [
  {
    universityId: "T100",
    fullName: "Professor Amina Yusuf",
    department: "Computer Science",
    specialization: "Databases",
    office: "Room 101",
    gender: "female",
  },
  {
    universityId: "T101",
    fullName: "Dr. Ahmed Nur",
    department: "Computer Science",
    specialization: "Algorithms",
    office: "Room 102",
    gender: "male",
  },
];

const COURSES = [
  {
    courseCode: "CS101",
    title: "Introduction to Computer Science",
    department: "Computer Science",
    credits: 3,
    semester: 1,
    description: "Foundations of programming, algorithms, and computational thinking.",
  },
  {
    courseCode: "CS201",
    title: "Data Structures and Algorithms",
    department: "Computer Science",
    credits: 4,
    semester: 2,
    description: "Core data structures, algorithm design, and complexity analysis.",
  },
  {
    courseCode: "CS301",
    title: "Database Systems",
    department: "Computer Science",
    credits: 3,
    semester: 3,
    description: "Relational and NoSQL databases, schema design, and queries.",
  },
];

const CLASSES = [
  {
    classCode: "CS101-A",
    courseCode: "CS101",
    semester: 1,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 201",
    maxStudents: 30,
    schedule: { day: "Monday", startTime: "09:00 AM", endTime: "10:30 AM" },
  },
  {
    classCode: "CS201-A",
    courseCode: "CS201",
    semester: 2,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 202",
    maxStudents: 30,
    schedule: { day: "Wednesday", startTime: "11:00 AM", endTime: "12:30 PM" },
  },
  {
    classCode: "CS301-A",
    courseCode: "CS301",
    semester: 3,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 203",
    maxStudents: 30,
    schedule: { day: "Friday", startTime: "02:00 PM", endTime: "03:30 PM" },
  },
];

const STUDENT_COUNT = 24;
const STUDENT_PREFIX = "CS2026";

async function createOrUpdateRegistry(entry) {
  const existing = await Registry.findOne({ universityId: entry.universityId });
  if (existing) {
    existing.fullName = entry.fullName;
    existing.role = entry.role;
    existing.department = entry.department;
    existing.gender = entry.gender;
    existing.semester = entry.semester || existing.semester;
    existing.status = entry.status || existing.status || "active";
    if (entry.password) {
      existing.password = entry.password;
    }
    return existing.save();
  }

  const registry = new Registry({
    ...entry,
    status: entry.status || "active",
    password: entry.password || DEFAULT_PASSWORD,
    isClaimed: false,
  });

  return registry.save();
}

async function createOrUpdateUser(registry, role, email) {
  const existingUser = await User.findOne({ registryId: registry._id }).select("+password");
  if (existingUser) {
    if (!existingUser.email && email) existingUser.email = email;
    if (!existingUser.password) existingUser.password = DEFAULT_PASSWORD;
    if (!existingUser.role) existingUser.role = role;
    if (!existingUser.universityId) existingUser.universityId = registry.universityId;
    if (!existingUser.registryModel) existingUser.registryModel = role === "teacher" ? "Teacher" : "UniversityStudent";
    existingUser.registryId = registry._id;
    existingUser.isUniversityVerified = true;
    existingUser.emailVerified = true;
    await existingUser.save();
    return existingUser;
  }

  const user = await User.create({
    name: registry.fullName,
    email: email || `${registry.universityId.toLowerCase()}@example.edu`,
    password: DEFAULT_PASSWORD,
    provider: "local",
    role,
    status: "active",
    isVerified: true,
    emailVerified: true,
    isUniversityVerified: true,
    universityId: registry.universityId,
    registryId: registry._id,
    registryModel: role === "teacher" ? "Teacher" : "UniversityStudent",
  });

  return user;
}

async function createOrUpdateTeacher(registry, user, teacherData) {
  const existing = await Teacher.findOne({ registryId: registry._id });
  if (existing) {
    existing.userId = user._id;
    existing.office = teacherData.office;
    existing.specialization = teacherData.specialization;
    existing.qualifications = teacherData.qualifications || existing.qualifications;
    return existing.save();
  }

  return Teacher.create({
    registryId: registry._id,
    userId: user._id,
    office: teacherData.office,
    specialization: teacherData.specialization,
    qualifications: teacherData.qualifications || ["MSc"],
  });
}

async function createOrUpdateStudent(registry, user) {
  const existing = await UniversityStudent.findOne({ registryId: registry._id });
  if (existing) {
    existing.userId = user._id;
    existing.advisor = existing.advisor || null;
    if (!existing.classes) existing.classes = [];
    if (!existing.enrolledCourses) existing.enrolledCourses = [];
    return existing.save();
  }

  return UniversityStudent.create({
    registryId: registry._id,
    userId: user._id,
    classes: [],
    enrolledCourses: [],
  });
}

async function seed() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected to MongoDB:", MONGO_URI);

    // Courses and classes are rebuilt here; existing students and teachers are preserved.
    await Course.deleteMany({});
    await Class.deleteMany({});

    const teacherRecords = [];
    for (const teacher of TEACHERS) {
      const registry = await createOrUpdateRegistry({
        universityId: teacher.universityId,
        fullName: teacher.fullName,
        role: "teacher",
        department: teacher.department,
        gender: teacher.gender,
        password: DEFAULT_PASSWORD,
      });

      const user = await createOrUpdateUser(registry, "teacher", `${teacher.universityId.toLowerCase()}@example.edu`);
      const teacherRecord = await createOrUpdateTeacher(registry, user, teacher);
      teacherRecords.push(teacherRecord);
      console.log(`Teacher ready: ${registry.universityId} - ${registry.fullName}`);
    }

    const createdCourses = [];
    for (const courseData of COURSES) {
      const course = await Course.create(courseData);
      createdCourses.push(course);
      console.log(`Created course: ${course.courseCode}`);
    }

    const createdClasses = [];
    for (let i = 0; i < CLASSES.length; i += 1) {
      const classData = CLASSES[i];
      const course = createdCourses.find((c) => c.courseCode === classData.courseCode);
      if (!course) throw new Error(`Course not found: ${classData.courseCode}`);
      const teacher = teacherRecords[i % teacherRecords.length];
      const cls = await Class.create({
        classCode: classData.classCode,
        courseId: course._id,
        teacherId: teacher._id,
        semester: classData.semester,
        academicYear: classData.academicYear,
        section: classData.section,
        room: classData.room,
        maxStudents: classData.maxStudents,
        schedule: classData.schedule,
        students: [],
      });
      createdClasses.push(cls);
      console.log(`Created class: ${cls.classCode}`);
    }

    const studentRecords = [];
    for (let i = 1; i <= STUDENT_COUNT; i += 1) {
      const universityId = `${STUDENT_PREFIX}${String(i).padStart(3, "0")}`;
      const fullName = `Student ${String(i).padStart(3, "0")}`;
      const department = "Computer Science";
      const semester = (i % 8) + 1;
      const gender = i % 2 === 0 ? "male" : "female";

      const registry = await createOrUpdateRegistry({
        universityId,
        fullName,
        role: "student",
        department,
        semester,
        gender,
        password: DEFAULT_PASSWORD,
      });

      const user = await createOrUpdateUser(registry, "student", `${universityId.toLowerCase()}@example.edu`);
      const studentRecord = await createOrUpdateStudent(registry, user);
      studentRecords.push(studentRecord);
    }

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
      console.log(`Assigned students to class: ${cls.classCode}`);
    }

    for (const teacher of teacherRecords) {
      teacher.courses = createdCourses.map((course) => course._id);
      teacher.classes = createdClasses.filter((cls) => cls.teacherId.equals(teacher._id)).map((cls) => cls._id);
      await teacher.save();
    }

    console.log("Seed complete:");
    console.log(`- Teachers: ${teacherRecords.length}`);
    console.log(`- Courses: ${createdCourses.length}`);
    console.log(`- Classes: ${createdClasses.length}`);
    console.log(`- Students: ${studentRecords.length}`);

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("Seed failed:", error);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
}

seed();
