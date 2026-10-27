import Group from "../model/Group.js";
import Department from "../model/Department.js";
import { getAcademicProfile } from "./academicProfile.js";

const creationLocks = new Map();

const idOf = (value) => value?._id?.toString?.() ?? value?.toString?.() ?? null;
const uniqueById = (items = []) => [
  ...new Map(items.filter(Boolean).map((item) => [idOf(item), item])).values(),
];
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const findOrCreateGroup = async (query, fields) => {
  const key = JSON.stringify(
    Object.fromEntries(
      Object.entries(query).map(([name, value]) => [name, idOf(value) ?? value])
    )
  );
  const existing = await Group.findOne(query);
  if (existing) {
    Object.assign(existing, fields);
    await existing.save();
    return existing;
  }

  const pending = creationLocks.get(key);
  if (pending) return pending;

  const creation = (async () => {
    const created = await Group.findOne(query);
    if (created) {
      Object.assign(created, fields);
      await created.save();
      return created;
    }
    try {
      return await Group.create({ ...query, ...fields });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const duplicate = await Group.findOne(query);
      if (!duplicate) throw error;
      return duplicate;
    }
  })();
  creationLocks.set(key, creation);
  try {
    return await creation;
  } finally {
    creationLocks.delete(key);
  }
};

const findDepartment = async (name) => {
  const normalized = typeof name === "string" ? name.trim() : "";
  if (!normalized) return null;
  let department = await findExistingDepartment(normalized);
  if (!department) department = await Department.create({ name: normalized });
  return department;
};

const findExistingDepartment = (name) => {
  const normalized = typeof name === "string" ? name.trim() : "";
  if (!normalized) return null;
  return Department.findOne({ name: new RegExp(`^${escapeRegex(normalized)}$`, "i") });
};

const departmentForCourse = async (course, fallbackDepartment) => {
  const name = typeof course?.department === "string" ? course.department.trim() : "";
  return name ? findDepartment(name) : fallbackDepartment;
};

const addMemberIfMissing = async (group, userId, role) => {
  const result = await Group.updateOne(
    { _id: group._id, "members.user": { $ne: userId } },
    {
      $push: { members: { user: userId, role } },
      $inc: { "stats.memberCount": 1 },
    }
  );
  if (result.modifiedCount) return;

  await Group.updateOne(
    { _id: group._id, "members.user": userId, "members.role": { $ne: role } },
    { $set: { "members.$.role": role } }
  );
};

const ensureAdminLevel = async (group, userId) => {
  await Group.updateOne(
    { _id: group._id, "members.user": userId, "members.role": "teacher" },
    { $set: { "members.$.adminLevel": "group_admin" } }
  );
};

const addDesiredGroup = async (desired, query, fields, role, userId, isAssignedTeacher = false) => {
  const group = await findOrCreateGroup(query, fields);
  desired.add(group._id.toString());
  await addMemberIfMissing(group, userId, role);
  if (isAssignedTeacher) await ensureAdminLevel(group, userId);
};

const removeIneligibleMemberships = async (userId, eligibleGroupIds) => {
  const existingGroups = await Group.find({ "members.user": userId });
  for (const group of existingGroups) {
    if (eligibleGroupIds.has(group._id.toString())) continue;
    group.members = group.members.filter((member) => idOf(member.user) !== idOf(userId));
    group.stats.memberCount = group.members.length;
    await group.save();
  }
};

export const ensureUserGroups = async (user) => {
  const userId = user?._id;
  if (!userId || !["admin", "student", "teacher"].includes(user.role)) return;

  if (user.role === "admin") {
    await ensureAdministratorAccess(user);
    return;
  }

  const desired = new Set();
  await addDesiredGroup(
    desired,
    { type: "university" },
    { name: "UNISO Community", managedBy: "system" },
    user.role,
    userId
  );

  const resolved = await getAcademicProfile(user);
  if (!resolved || resolved.kind !== user.role) {
    await removeIneligibleMemberships(userId, desired);
    return;
  }

  const { kind, profile } = resolved;
  const department = await findDepartment(profile.department);
  const teacherDepartments = new Map();
  if (department) teacherDepartments.set(department._id.toString(), department);
  if (kind === "teacher") {
    for (const course of uniqueById([
      ...(profile.courses || []),
      ...uniqueById(profile.classes).map((cls) => cls.courseId).filter(Boolean),
    ])) {
      const relevantDepartment = await departmentForCourse(course, department);
      if (relevantDepartment) teacherDepartments.set(relevantDepartment._id.toString(), relevantDepartment);
    }
  }
  if (department) {
    await addDesiredGroup(
      desired,
      { type: "department", departmentId: department._id },
      { name: department.name, managedBy: "system" },
      kind,
      userId
    );
  }

  const classes = uniqueById(profile.classes);
  const classCourses = classes.map((cls) => cls.courseId).filter(Boolean);
  const assignedCourses = uniqueById([
    ...(kind === "teacher" ? profile.courses || [] : profile.enrolledCourses || []),
    ...classCourses,
  ]);

  for (const cls of classes) {
    if (!cls._id || !cls.classCode) continue;
    await addDesiredGroup(
      desired,
      { type: "class", classId: cls._id },
      { name: cls.classCode, courseId: cls.courseId?._id ?? cls.courseId, semester: cls.semester, managedBy: "teacher" },
      kind,
      userId,
      kind === "teacher"
    );
  }

  const semesterDepartments = new Map();
  if (kind === "student") {
    const semester = Number(profile.semester);
    if (Number.isInteger(semester) && semester > 0) {
      semesterDepartments.set(`${idOf(department) ?? "university"}:${semester}`, {
        semester,
        departmentId: department?._id,
        departmentName: department?.name,
      });
    }
  } else {
    for (const cls of classes) {
      const semester = Number(cls.semester);
      if (!Number.isInteger(semester) || semester <= 0) continue;
      const courseDepartment = await departmentForCourse(cls.courseId, department);
      semesterDepartments.set(`${idOf(courseDepartment) ?? "university"}:${semester}`, {
        semester,
        departmentId: courseDepartment?._id,
        departmentName: courseDepartment?.name,
      });
    }
    for (const course of uniqueById(profile.courses)) {
      const semester = Number(course.semester);
      if (!Number.isInteger(semester) || semester <= 0) continue;
      const courseDepartment = await departmentForCourse(course, department);
      semesterDepartments.set(`${idOf(courseDepartment) ?? "university"}:${semester}`, {
        semester,
        departmentId: courseDepartment?._id,
        departmentName: courseDepartment?.name,
      });
    }
  }

  for (const { semester, departmentId, departmentName } of semesterDepartments.values()) {
    const query = { type: "semester", semester };
    if (departmentId) query.departmentId = departmentId;
    await addDesiredGroup(
      desired,
      query,
      { name: `${departmentName || "University"} — Semester ${semester}`, managedBy: "system" },
      kind,
      userId
    );
  }

  for (const course of assignedCourses) {
    if (!course?._id || !course.title) continue;
    await addDesiredGroup(
      desired,
      { type: "course", courseId: course._id },
      {
        name: course.title,
        courseCode: course.courseCode,
        semester: course.semester,
        managedBy: "teacher",
      },
      kind,
      userId,
      kind === "teacher"
    );
  }

  if (kind === "teacher") {
    for (const teacherDepartment of teacherDepartments.values()) {
      await addDesiredGroup(
        desired,
        { type: "department", departmentId: teacherDepartment._id },
        { name: teacherDepartment.name, managedBy: "system" },
        "teacher",
        userId
      );
      await addDesiredGroup(
        desired,
        { type: "teacher_group", departmentId: teacherDepartment._id },
        { name: `${teacherDepartment.name} Teachers`, managedBy: "system" },
        "teacher",
        userId
      );
    }
  }

  await removeIneligibleMemberships(userId, desired);
};

export const ensureAdministratorAccess = async (adminUser) => {
  const groups = await Group.find({});
  for (const group of groups) {
    const member = group.findMember(adminUser._id);
    if (!member) {
      await Group.updateOne(
        { _id: group._id, "members.user": { $ne: adminUser._id } },
        {
          $push: { members: { user: adminUser._id, role: "admin", adminLevel: "group_admin" } },
          $inc: { "stats.memberCount": 1 },
        }
      );
    } else if (member.role !== "admin" || member.adminLevel !== "group_admin") {
      await Group.updateOne(
        { _id: group._id, "members.user": adminUser._id },
        { $set: { "members.$.role": "admin", "members.$.adminLevel": "group_admin" } }
      );
    }
  }
};

export const isUserEligibleForGroup = async (user, group) => {
  if (user?.role === "admin") return true;
  if (!user || !group || !["student", "teacher"].includes(user.role)) return false;

  if (group.type === "university") return true;
  const resolved = await getAcademicProfile(user);
  if (!resolved || resolved.kind !== user.role) return false;

  const { kind, profile } = resolved;
  const department = await findExistingDepartment(profile.department);
  const groupDepartmentId = idOf(group.departmentId);
  const classes = uniqueById(profile.classes);
  const courses = uniqueById([
    ...(kind === "teacher" ? profile.courses || [] : profile.enrolledCourses || []),
    ...classes.map((cls) => cls.courseId).filter(Boolean),
  ]);

  const assignedDepartments = new Set(department ? [idOf(department._id)] : []);
  if (kind === "teacher") {
    for (const course of uniqueById([
      ...(profile.courses || []),
      ...classes.map((cls) => cls.courseId).filter(Boolean),
    ])) {
      const courseDepartment = await departmentForCourse(course, department);
      if (courseDepartment) assignedDepartments.add(idOf(courseDepartment._id));
    }
  }

  if (group.type === "department") return assignedDepartments.has(groupDepartmentId);
  if (group.type === "teacher_group") return kind === "teacher" && assignedDepartments.has(groupDepartmentId);
  if (group.type === "class") {
    return classes.some((cls) => idOf(cls) === idOf(group.classId));
  }
  if (group.type === "course") {
    return courses.some((course) => idOf(course) === idOf(group.courseId));
  }
  if (group.type !== "semester") return false;

  const semester = Number(group.semester);
  if (!Number.isInteger(semester) || semester <= 0) return false;
  if (kind === "student") {
    return Number(profile.semester) === semester && (!groupDepartmentId || assignedDepartments.has(groupDepartmentId));
  }

  const assignedSemesters = [];
  for (const cls of classes) {
    if (Number(cls.semester) !== semester) continue;
    const courseDepartment = await departmentForCourse(cls.courseId, department);
    if (!groupDepartmentId || idOf(courseDepartment) === groupDepartmentId) assignedSemesters.push(semester);
  }
  for (const course of uniqueById(profile.courses)) {
    if (Number(course.semester) !== semester) continue;
    const courseDepartment = await departmentForCourse(course, department);
    if (!groupDepartmentId || idOf(courseDepartment) === groupDepartmentId) assignedSemesters.push(semester);
  }
  return assignedSemesters.length > 0;
};
