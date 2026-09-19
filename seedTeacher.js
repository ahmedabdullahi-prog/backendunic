// seedTeacher.js — Run: npm run seed:teacher
import mongoose from "mongoose";
import dotenv from "dotenv";
import Teacher from "./model/Teacher.js";
import Course from "./model/course.js";
import Class from "./model/class.js";
import User from "./model/User.js";
import Registry from "./model/Registry.js";
import UniversityStudent from "./model/UniversityStudent.js";

dotenv.config();

const MONGO_URI = process.env.DATABASEURL;

const TEACHER_UNIVERSITY_ID = "T4";
const STUDENT_ID_START = 42000;
const STUDENT_ID_END = 42045;
const DEFAULT_STUDENT_PASSWORD = "Password123";

const COURSES = [
    {
        courseCode: "CS101",
        title: "Introduction to Computer Science",
        department: "Computer Science",
        credits: 3,
        description: "Foundations of programming, algorithms, and computational thinking.",
    },
    {
        courseCode: "CS201",
        title: "Data Structures and Algorithms",
        department: "Computer Science",
        credits: 4,
        description: "Core data structures, algorithm design, complexity analysis, and problem solving.",
    },
    {
        courseCode: "CS301",
        title: "Database Systems",
        department: "Computer Science",
        credits: 3,
        description: "Relational databases, MongoDB, schema design, and query optimization.",
    },
];

const CLASSES = [
    {
        classCode: "CS101-A",
        courseCode: "CS101",
        semester: 1,
        year: new Date().getFullYear(),
        schedule: { day: "Monday", time: "09:00 AM" },
    },
    {
        classCode: "CS201-A",
        courseCode: "CS201",
        semester: 2,
        year: new Date().getFullYear(),
        schedule: { day: "Wednesday", time: "11:00 AM" },
    },
    {
        classCode: "CS301-A",
        courseCode: "CS301",
        semester: 3,
        year: new Date().getFullYear(),
        schedule: { day: "Friday", time: "02:00 PM" },
    },
];

const seed = async () => {
    try {
        await mongoose.connect(MONGO_URI);
        console.log("Connected to MongoDB:", MONGO_URI);

        const teacher = await Teacher.findOne({ universityId: TEACHER_UNIVERSITY_ID });
        if (!teacher) {
            console.error(
                `Teacher record not found for universityId='${TEACHER_UNIVERSITY_ID}'. Please create the teacher first.`
            );
            process.exit(1);
        }

        console.log(`Using teacher: ${teacher.fullName || teacher._id} (${teacher.universityId})`);

        console.log("Clearing existing courses and classes...");
        await Course.deleteMany({});
        await Class.deleteMany({});

        const createdCourses = [];
        for (const courseData of COURSES) {
            const course = await Course.create({
                ...courseData,
                teacherId: teacher._id,
            });
            createdCourses.push(course);
            console.log(`Created course: ${course.courseCode}`);
        }

        const createdClasses = [];
        for (const classData of CLASSES) {
            const course = createdCourses.find((c) => c.courseCode === classData.courseCode);
            if (!course) {
                throw new Error(`Missing course for class ${classData.classCode}`);
            }

            const cls = await Class.create({
                classCode: classData.classCode,
                courseId: course._id,
                teacherId: teacher._id,
                semester: classData.semester,
                year: classData.year,
                students: [],
                schedule: classData.schedule,
            });
            createdClasses.push(cls);
            console.log(`Created class: ${cls.classCode}`);
        }

        const studentIds = Array.from(
            { length: STUDENT_ID_END - STUDENT_ID_START + 1 },
            (_, i) => String(STUDENT_ID_START + i)
        );

        const existingRegistries = await Registry.find({
            universityId: { $in: studentIds },
            role: "student",
        });

        const existingRegistryIds = new Set(existingRegistries.map((reg) => reg.universityId));
        const missingRegistryIds = studentIds.filter((id) => !existingRegistryIds.has(id));

        if (missingRegistryIds.length) {
            console.log(`Creating ${missingRegistryIds.length} missing registry student entries...`);
            for (const [index, universityId] of missingRegistryIds.entries()) {
                const registryStudent = new Registry({
                    universityId,
                    fullName: `Student ${universityId}`,
                    role: "student",
                    department: "Computer Science",
                    status: "active",
                    gender: index % 2 === 0 ? "male" : "female",
                    semester: (index % 8) + 1,
                    password: DEFAULT_STUDENT_PASSWORD,
                    isClaimed: false,
                    email: `student${universityId}@example.com`,
                });
                await registryStudent.save();
            }
        }

        const registries = await Registry.find({
            universityId: { $in: studentIds },
            role: "student",
        });

        const studentUsers = [];
        for (const registryEntry of registries) {
            let user = await User.findOne({ registryId: registryEntry._id }).select("+password");
            if (!user) {
                user = await User.findOne({ universityId: registryEntry.universityId, role: "student" });
            }

            if (!user) {
                user = await User.create({
                    name: registryEntry.fullName,
                    email: registryEntry.email || `student${registryEntry.universityId}@example.com`,
                    password: DEFAULT_STUDENT_PASSWORD,
                    provider: "local",
                    role: "student",
                    status: "active",
                    isVerified: true,
                    emailVerified: true,
                    isUniversityVerified: true,
                    universityId: registryEntry.universityId,
                    registryId: registryEntry._id,
                    registryModel: "UniversityStudent",
                });
                registryEntry.claimedBy = user._id;
                registryEntry.isClaimed = true;
                await registryEntry.save();
            }

            let universityStudent = await UniversityStudent.findOne({ registryId: registryEntry._id });
            if (!universityStudent) {
                universityStudent = await UniversityStudent.create({
                    registryId: registryEntry._id,
                    userId: user._id,
                    universityId: registryEntry.universityId,
                    fullName: registryEntry.fullName,
                    email: registryEntry.email,
                    gender: registryEntry.gender,
                    semester: registryEntry.semester,
                    department: registryEntry.department,
                    isClaimed: registryEntry.isClaimed,
                    classes: [],
                    enrolledCourses: [],
                });
            } else {
                let needsSave = false;
                if (!universityStudent.userId) {
                    universityStudent.userId = user._id;
                    needsSave = true;
                }
                if (!universityStudent.universityId) {
                    universityStudent.universityId = registryEntry.universityId;
                    needsSave = true;
                }
                if (!universityStudent.fullName) {
                    universityStudent.fullName = registryEntry.fullName;
                    needsSave = true;
                }
                if (!universityStudent.email && registryEntry.email) {
                    universityStudent.email = registryEntry.email;
                    needsSave = true;
                }
                if (!universityStudent.gender && registryEntry.gender) {
                    universityStudent.gender = registryEntry.gender;
                    needsSave = true;
                }
                if (!universityStudent.semester && registryEntry.semester) {
                    universityStudent.semester = registryEntry.semester;
                    needsSave = true;
                }
                if (!universityStudent.department && registryEntry.department) {
                    universityStudent.department = registryEntry.department;
                    needsSave = true;
                }
                if (!universityStudent.isClaimed && registryEntry.isClaimed) {
                    universityStudent.isClaimed = registryEntry.isClaimed;
                    needsSave = true;
                }
                if (needsSave) {
                    await universityStudent.save();
                }
            }

            studentUsers.push({ user, universityStudent });
        }

        const classGroups = [[], [], []];
        studentUsers.forEach((student, index) => {
            classGroups[index % classGroups.length].push(student);
        });

        for (let i = 0; i < createdClasses.length; i++) {
            const cls = createdClasses[i];
            const group = classGroups[i] || [];
            cls.students = group.map((entry) => entry.user._id);
            await cls.save();

            for (const entry of group) {
                const us = entry.universityStudent;
                if (!us.classes.some((c) => c.equals(cls._id))) {
                    us.classes.push(cls._id);
                    await us.save();
                }
            }

            console.log(`Assigned ${group.length} students to class ${cls.classCode}`);
        }

        teacher.courses = createdCourses.map((c) => c._id);
        teacher.classes = createdClasses.map((c) => c._id);
        await teacher.save();

        console.log(`Assigned ${createdCourses.length} courses and ${createdClasses.length} classes to teacher ${TEACHER_UNIVERSITY_ID}.`);
        console.log("Seed complete.");
        await mongoose.disconnect();
        process.exit(0);
    } catch (error) {
        console.error("Seeding failed:", error);
        await mongoose.disconnect().catch(() => { });
        process.exit(1);
    }
};

seed();
