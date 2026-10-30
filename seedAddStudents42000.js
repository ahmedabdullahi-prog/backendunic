import "./config/config.js";
import mongoose from "mongoose";
import Registry from "./model/Registry.js";
import User from "./model/User.js";
import UniversityStudent from "./model/UniversityStudent.js";
import Teacher from "./model/Teacher.js";
import Class from "./model/class.js";
import Course from "./model/course.js";

const MONGO_URI = process.env.DATABASEURL;
const TEACHER_REGISTRY_ID = process.env.TEACHER_REGISTRY_ID || "6a5b5c34de261436842b3c04";
const STUDENT_START = Number(process.env.STUDENT_START) || 42000;
const STUDENT_COUNT = Number(process.env.STUDENT_COUNT) || 45;
const DEFAULT_PASSWORD = process.env.DEFAULT_PASSWORD?.trim();

const padIds = (start, count) => {
  const ids = [];
  for (let i = 0; i < count; i++) ids.push(String(start + i));
  return ids;
};

const ensureUserForRegistry = async (reg, index) => {
  let user = await User.findOne({ registryId: reg._id }).select("+password");
  if (!user) {
    user = await User.findOne({ universityId: reg.universityId, role: "student" });
  }
  if (!user) {
    user = await User.create({
      name: reg.fullName || `Student ${reg.universityId}`,
      email: reg.email || `${String(reg.universityId).toLowerCase()}@example.edu`,
      password: DEFAULT_PASSWORD,
      provider: "local",
      role: "student",
      status: "active",
      isVerified: true,
      emailVerified: true,
      isUniversityVerified: true,
      universityId: reg.universityId,
      registryId: reg._id,
      registryModel: "UniversityStudent",
    });
    reg.isClaimed = true;
    reg.claimedBy = user._id;
    await reg.save();
  }
  return user;
};

const ensureUniversityStudent = async (reg, user) => {
  let us = await UniversityStudent.findOne({ registryId: reg._id });
  if (!us) {
    us = await UniversityStudent.create({
      registryId: reg._id,
      userId: user._id,
      classes: [],
      enrolledCourses: [],
    });
  } else {
    let changed = false;
    if (!us.userId) { us.userId = user._id; changed = true; }
    if (changed) await us.save();
  }
  return us;
};

const run = async () => {
  try {
    if (!DEFAULT_PASSWORD) {
      throw new Error("Set DEFAULT_PASSWORD in backendunic/.env before running this seed script.");
    }

    console.log("Connecting to MongoDB...");
    await mongoose.connect(MONGO_URI);

    const teacher = await Teacher.findOne({ registryId: TEACHER_REGISTRY_ID });
    if (!teacher) throw new Error(`Teacher with registryId=${TEACHER_REGISTRY_ID} not found`);
    console.log(`Found teacher ${teacher._id}`);

    const classes = await Class.find({ teacherId: teacher._id });
    if (!classes.length) throw new Error("Teacher has no classes to assign students to");
    console.log(`Teacher has ${classes.length} classes: ${classes.map(c=>c.classCode).join(', ')}`);

    const ids = padIds(STUDENT_START, STUDENT_COUNT);
    const regs = await Registry.find({ universityId: { $in: ids }, role: "student" }).lean();
    console.log(`Found ${regs.length} registry students matching ${STUDENT_START}..`);

    const regsById = new Map(regs.map(r => [String(r.universityId), r]));
    const added = { studentsCreated:0, usersCreated:0, assignments:0 };

    for (let i = 0; i < ids.length; i++) {
      const uid = ids[i];
      const regDoc = regsById.get(uid);
      if (!regDoc) continue;

      // reload reg as full model doc to allow saving
      const reg = await Registry.findById(regDoc._id);
      const user = await ensureUserForRegistry(reg, i);
      if (user && (!user._id)) added.usersCreated++;

      const us = await ensureUniversityStudent(reg, user);
      if (us && us._id) added.studentsCreated++;

      // assign to classes round-robin
      const cls = classes[i % classes.length];
      const clsDoc = await Class.findById(cls._id);
      if (!clsDoc.students.some(s => s.equals(us._id))) {
        clsDoc.students.push(us._id);
        await clsDoc.save();
        added.assignments++;
      }

      if (!us.classes.some(c => c.equals(cls._id))) {
        us.classes.push(cls._id);
        if (!us.enrolledCourses.some(ec => ec.equals(cls.courseId))) us.enrolledCourses.push(cls.courseId);
        await us.save();
      }
    }

    console.log('Done:', added);
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('Seeder failed:', err);
    await mongoose.disconnect().catch(()=>{});
    process.exit(1);
  }
};

run();
