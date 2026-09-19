/**
 * Seed Teacher T1 with courses, classes, and students — ready for exam creation.
 *
 * Creates:
 *  - Registry + User + Teacher for T1 (Teacher 1)
 *  - 3 courses (CS101, CS201, CS301)
 *  - 3 classes owned by T1
 *  - 24 students enrolled across those classes
 *
 * Login (after seed):
 *  Teacher: t1@example.edu / Password123  (universityId: T1)
 *  Student: cs2026001@example.edu / Password123  (etc.)
 *
 * Usage: node seedT1.js
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
import Registry from "./model/Registry.js";
import User from "./model/User.js";
import UniversityStudent from "./model/UniversityStudent.js";
import Teacher from "./model/Teacher.js";
import Course from "./model/course.js";
import Class from "./model/class.js";

dotenv.config();

const MONGO_URI = process.env.DATABASEURL || "mongodb://localhost:27017/E-LibraryTimeReservation";
const DEFAULT_PASSWORD = "Password123";

const TEACHER = {
  universityId: "T1",
  fullName: "Teacher 1",
  department: "Computer Science",
  specialization: "Software Engineering",
  office: "Room 101",
  gender: "male",
  qualifications: ["MSc", "PhD"],
};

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
    classCode: "CS101-T1",
    courseCode: "CS101",
    semester: 1,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 201",
    maxStudents: 40,
    schedule: { day: "Monday", startTime: "09:00 AM", endTime: "10:30 AM" },
  },
  {
    classCode: "CS201-T1",
    courseCode: "CS201",
    semester: 2,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 202",
    maxStudents: 40,
    schedule: { day: "Wednesday", startTime: "11:00 AM", endTime: "12:30 PM" },
  },
  {
    classCode: "CS301-T1",
    courseCode: "CS301",
    semester: 3,
    academicYear: "2026-2027",
    section: "A",
    room: "Room 203",
    maxStudents: 40,
    schedule: { day: "Friday", startTime: "02:00 PM", endTime: "03:30 PM" },
  },
];

const STUDENT_COUNT = 24;
const STUDENT_PREFIX = "CS2026";

async function createOrUpdateRegistry(entry) {
  const universityId = String(entry.universityId).toUpperCase();
  const existing = await Registry.findOne({ universityId });
  if (existing) {
    existing.fullName = entry.fullName;
    existing.role = entry.role;
    existing.department = entry.department;
    existing.gender = entry.gender;
    existing.semester = entry.semester || existing.semester;
    existing.status = entry.status || existing.status || "active";
    if (entry.password) existing.password = entry.password;
    return existing.save();
  }

  return new Registry({
    ...entry,
    universityId,
    status: entry.status || "active",
    password: entry.password || DEFAULT_PASSWORD,
    isClaimed: false,
  }).save();
}

async function createOrUpdateUser(registry, role, email) {
  const existingUser = await User.findOne({ registryId: registry._id }).select("+password");
  if (existingUser) {
    if (!existingUser.email && email) existingUser.email = email;
    if (!existingUser.password) existingUser.password = DEFAULT_PASSWORD;
    existingUser.role = role;
    existingUser.universityId = registry.universityId;
    existingUser.registryModel = role === "teacher" ? "Teacher" : "UniversityStudent";
    existingUser.registryId = registry._id;
    existingUser.isUniversityVerified = true;
    existingUser.emailVerified = true;
    existingUser.isVerified = true;
    existingUser.status = "active";
    await existingUser.save();
    return existingUser;
  }

  // Prefer email uniqueness: update if email already exists
  const byEmail = await User.findOne({ email }).select("+password");
  if (byEmail) {
    byEmail.name = registry.fullName;
    byEmail.password = DEFAULT_PASSWORD;
    byEmail.role = role;
    byEmail.status = "active";
    byEmail.isVerified = true;
    byEmail.emailVerified = true;
    byEmail.isUniversityVerified = true;
    byEmail.universityId = registry.universityId;
    byEmail.registryId = registry._id;
    byEmail.registryModel = role === "teacher" ? "Teacher" : "UniversityStudent";
    await byEmail.save();
    return byEmail;
  }

  return User.create({
    name: registry.fullName,
    email,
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
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 45000 });
    console.log("Connected to MongoDB:", mongoose.connection.name);

    // --- Teacher T1 ---
    const registry = await createOrUpdateRegistry({
      universityId: TEACHER.universityId,
      fullName: TEACHER.fullName,
      role: "teacher",
      department: TEACHER.department,
      gender: TEACHER.gender,
      password: DEFAULT_PASSWORD,
    });

    // Mark claimed so login works without re-verify flow
    if (!registry.isClaimed) {
      registry.isClaimed = true;
    }

    const user = await createOrUpdateUser(
      registry,
      "teacher",
      `${TEACHER.universityId.toLowerCase()}@example.edu`
    );

    if (!registry.claimedBy || String(registry.claimedBy) !== String(user._id)) {
      registry.claimedBy = user._id;
      await registry.save();
    }

    const teacher = await createOrUpdateTeacher(registry, user, TEACHER);
    console.log(`Teacher ready: ${registry.universityId} - ${registry.fullName} (_id=${teacher._id})`);

    // --- Courses (upsert by courseCode) ---
    const createdCourses = [];
    for (const courseData of COURSES) {
      const course = await Course.findOneAndUpdate(
        { courseCode: courseData.courseCode },
        {
          $set: {
            ...courseData,
            coordinator: teacher._id,
          },
        },
        { returnDocument: "after", upsert: true }
      );
      createdCourses.push(course);
      console.log(`Course ready: ${course.courseCode} - ${course.title}`);
    }

    // --- Classes owned by T1 ---
    const createdClasses = [];
    for (const classData of CLASSES) {
      const course = createdCourses.find((c) => c.courseCode === classData.courseCode);
      if (!course) throw new Error(`Course missing for class ${classData.classCode}`);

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
      console.log(`Class ready: ${cls.classCode} → ${course.courseCode}`);
    }

    // --- Students ---
    const studentRecords = [];
    for (let i = 1; i <= STUDENT_COUNT; i += 1) {
      const universityId = `${STUDENT_PREFIX}${String(i).padStart(3, "0")}`;
      const fullName = `Student ${String(i).padStart(3, "0")}`;
      const studentRegistry = await createOrUpdateRegistry({
        universityId,
        fullName,
        role: "student",
        department: "Computer Science",
        semester: (i % 8) + 1,
        gender: i % 2 === 0 ? "male" : "female",
        password: DEFAULT_PASSWORD,
      });

      const studentUser = await createOrUpdateUser(
        studentRegistry,
        "student",
        `${universityId.toLowerCase()}@example.edu`
      );

      if (!studentRegistry.isClaimed) {
        studentRegistry.isClaimed = true;
        studentRegistry.claimedBy = studentUser._id;
        await studentRegistry.save();
      }

      const student = await createOrUpdateStudent(studentRegistry, studentUser);
      studentRecords.push(student);
    }
    console.log(`Students ready: ${studentRecords.length}`);

    // Reset class student lists for a clean enrollment
    for (const cls of createdClasses) {
      cls.students = [];
    }

    for (const student of studentRecords) {
      student.classes = [];
      student.enrolledCourses = [];
    }

    // Enroll students round-robin across T1 classes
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
      console.log(`Enrolled ${cls.students.length} students in ${cls.classCode}`);
    }

    teacher.courses = createdCourses.map((c) => c._id);
    teacher.classes = createdClasses.map((c) => c._id);
    await teacher.save();

    console.log("\n=== Seed T1 complete ===");
    console.log(`Teacher:  T1 / ${user.email} / ${DEFAULT_PASSWORD}`);
    console.log(`Courses:  ${createdCourses.map((c) => c.courseCode).join(", ")}`);
    console.log(`Classes:  ${createdClasses.map((c) => c.classCode).join(", ")}`);
    console.log(`Students: ${studentRecords.length} (e.g. cs2026001@example.edu / ${DEFAULT_PASSWORD})`);
    console.log("Teacher can now create exams for any of these classes.");

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("Seed T1 failed:", error);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
}

seed();
