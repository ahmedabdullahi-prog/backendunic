import Group from "../model/Group.js";
import Department from "../model/Department.js";
import { getAcademicProfile } from "./academicProfile.js";

/**
 * "No manual joining." Every verified user is synced into exactly the groups their role +
 * academic record imply, and re-synced on every login so class/course/department changes
 * propagate automatically (spec: "Membership must be synchronized automatically whenever
 * Student changes class / Teacher assigned new class / Course assignment changes /
 * Department changes").
 *
 * Bootstrap admin levels (who starts out able to send/manage in a given group):
 *  - Teacher of a course/class -> group_admin of that course/class group (Level 2).
 *  - University Administrators -> group_admin of every official group (see
 *    ensureAdministratorAccess below), matching "Administrators can access every official group."
 *  - System groups (university/department/teacher_group) start with NO group_admin until an
 *    Administrator grants one — students/teachers must never be able to self-appoint here.
 */

const findOrCreateGroup = async (query, createFields) => {
  let group = await Group.findOne(query);
  if (group) return group;
  return Group.create({ ...query, ...createFields });
};

const addMemberIfMissing = async (group, userId, role, adminLevel = null) => {
  const existing = group.findMember(userId);
  if (existing) return;
  group.members.push({ user: userId, role, adminLevel });
  group.stats.memberCount = group.members.length;
  await group.save();
};

const ensureAdminLevel = async (group, userId, adminLevel) => {
  const member = group.findMember(userId);
  if (!member) return;
  if (member.adminLevel !== adminLevel) {
    member.adminLevel = adminLevel;
    await group.save();
  }
};

const findOrCreateDepartmentByName = async (name) => {
  if (!name) return null;
  let dept = await Department.findOne({ name });
  if (!dept) dept = await Department.create({ name });
  return dept;
};

export const ensureUserGroups = async (user) => {
  const jobs = [];

  // 1. University-wide group — everyone joins automatically.
  jobs.push(
    (async () => {
      const group = await findOrCreateGroup(
        { type: "university" },
        { name: "UNISO Community", managedBy: "system" }
      );
      await addMemberIfMissing(group, user._id, user.role === "admin" ? "admin" : "student");
    })()
  );

  if (user.role === "admin") {
    // University Administrators get group_admin on every official group — handled separately
    // below via ensureAdministratorAccess() since it must sweep ALL existing groups, not just
    // ones implied by an academic profile (admins typically don't have one).
    await Promise.all(jobs);
    await ensureAdministratorAccess(user);
    return;
  }

  const resolved = await getAcademicProfile(user);
  if (!resolved) {
    await Promise.all(jobs);
    return;
  }

  const { kind, profile } = resolved;
  const departmentName = profile.department;
  const semester = kind === "student" ? profile.semester : null;
  const department = departmentName ? await findOrCreateDepartmentByName(departmentName) : null;

  // 2. Department group (system-managed; students AND teachers join, teachers cannot manage it)
  if (department) {
    jobs.push(
      (async () => {
        const group = await findOrCreateGroup(
          { type: "department", departmentId: department._id },
          { name: department.name, managedBy: "system" }
        );
        await addMemberIfMissing(group, user._id, kind === "teacher" ? "teacher" : "student");
      })()
    );
  }

  // 3. Class groups — the assigned teacher becomes group_admin (Level 2) automatically.
  for (const cls of profile.classes || []) {
    jobs.push(
      (async () => {
        const group = await findOrCreateGroup(
          { type: "class", classId: cls._id },
          { name: cls.classCode, courseId: cls.courseId, semester: cls.semester, managedBy: "teacher" }
        );
        await addMemberIfMissing(group, user._id, kind === "teacher" ? "teacher" : "student");
        if (kind === "teacher") await ensureAdminLevel(group, user._id, "group_admin");
      })()
    );
  }

  // 4. Course groups — same pattern.
  const courses = kind === "teacher" ? profile.courses || [] : profile.enrolledCourses || [];
  for (const course of courses) {
    jobs.push(
      (async () => {
        const group = await findOrCreateGroup(
          { type: "course", courseId: course._id },
          { name: course.title, courseCode: course.courseCode, semester: course.semester, managedBy: "teacher" }
        );
        await addMemberIfMissing(group, user._id, kind === "teacher" ? "teacher" : "student");
        if (kind === "teacher") await ensureAdminLevel(group, user._id, "group_admin");
      })()
    );
  }

  // 5. Teacher-only department group — invisible to students by construction (only ever
  // populated with kind === "teacher"; students never enter this branch).
  if (kind === "teacher" && department) {
    jobs.push(
      (async () => {
        const group = await findOrCreateGroup(
          { type: "teacher_group", departmentId: department._id },
          { name: `${department.name} Teachers`, managedBy: "system" }
        );
        await addMemberIfMissing(group, user._id, "teacher");
      })()
    );
  }

  await Promise.all(jobs);
};

/** Administrators can access + manage every official group in the system. */
export const ensureAdministratorAccess = async (adminUser) => {
  const groups = await Group.find({});
  await Promise.all(
    groups.map(async (group) => {
      let member = group.findMember(adminUser._id);
      if (!member) {
        group.members.push({ user: adminUser._id, role: "admin", adminLevel: "group_admin" });
        group.stats.memberCount = group.members.length;
        await group.save();
      } else if (member.adminLevel !== "group_admin") {
        member.adminLevel = "group_admin";
        await group.save();
      }
    })
  );
};