import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  groups: [],
  departments: [],
  academicProfile: vi.fn(),
}));

const sameId = (left, right) => String(left?._id ?? left) === String(right?._id ?? right);
const matchesGroup = (group, query) => Object.entries(query).every(([key, value]) => {
  if (key === "type") return group.type === value;
  return sameId(group[key], value);
});
const makeGroup = (fields) => ({
  ...fields,
  _id: fields._id || `group-${mocks.groups.length + 1}`,
  members: fields.members || [],
  stats: { memberCount: fields.members?.length || 0, messageCount: 0 },
  findMember(userId) {
    return this.members.find((member) => sameId(member.user, userId));
  },
  async save() {},
});

vi.mock("../model/Group.js", () => ({
  default: {
    findOne: vi.fn(async (query) => mocks.groups.find((group) => matchesGroup(group, query)) || null),
    find: vi.fn(async (query = {}) => {
      if (query["members.user"]) {
        return mocks.groups.filter((group) => group.findMember(query["members.user"]));
      }
      return mocks.groups;
    }),
    create: vi.fn(async (fields) => {
      const group = makeGroup(fields);
      mocks.groups.push(group);
      return group;
    }),
    updateOne: vi.fn(async (query, update) => {
      const group = mocks.groups.find((item) => item._id === query._id);
      if (!group) return { modifiedCount: 0 };
      const targetId = query["members.user"]?.$ne ?? query["members.user"];
      const member = group.findMember(targetId);
      if (query["members.user"]?.$ne) {
        if (member) return { modifiedCount: 0 };
        group.members.push({ ...update.$push.members });
        group.stats.memberCount = (group.stats.memberCount || 0) + 1;
        return { modifiedCount: 1 };
      }
      if (!member) return { modifiedCount: 0 };
      if (query["members.role"] && member.role !== query["members.role"]) return { modifiedCount: 0 };
      if (query["members.role"]?.$ne && member.role === query["members.role"].$ne) return { modifiedCount: 0 };
      const role = update.$set?.["members.$.role"];
      const level = update.$set?.["members.$.adminLevel"];
      if (role) member.role = role;
      if (level) member.adminLevel = level;
      return { modifiedCount: 1 };
    }),
  },
}));

vi.mock("../model/Department.js", () => ({
  default: {
    findOne: vi.fn(async ({ name }) => mocks.departments.find((department) => name.test(department.name)) || null),
    create: vi.fn(async ({ name }) => {
      const department = { _id: `department-${mocks.departments.length + 1}`, name };
      mocks.departments.push(department);
      return department;
    }),
  },
}));

vi.mock("../services/academicProfile.js", () => ({
  getAcademicProfile: mocks.academicProfile,
}));

const { ensureUserGroups } = await import("../services/groupProvisioning.js");

const groupFor = (type, match = {}) => mocks.groups.find((group) =>
  group.type === type && Object.entries(match).every(([key, value]) => sameId(group[key], value))
);

describe("academic group membership synchronization", () => {
  beforeEach(() => {
    mocks.groups.length = 0;
    mocks.departments.length = 0;
    mocks.academicProfile.mockReset();
  });

  it("adds students to the university, department, current semester, assigned classes, and enrolled courses", async () => {
    const student = { _id: "student-1", role: "student" };
    mocks.academicProfile.mockResolvedValue({
      kind: "student",
      profile: {
        department: "Computer Science",
        semester: 3,
        classes: [{ _id: "class-1", classCode: "CS-301-A", semester: 3, courseId: { _id: "course-1", title: "Algorithms", courseCode: "CS301", semester: 3 } }],
        enrolledCourses: [{ _id: "course-2", title: "Databases", courseCode: "CS302", semester: 3 }],
      },
    });

    await ensureUserGroups(student);
    await ensureUserGroups(student);

    expect(groupFor("university").findMember(student._id)).toMatchObject({ role: "student" });
    expect(groupFor("department").findMember(student._id)).toBeTruthy();
    expect(groupFor("semester", { semester: 3 }).findMember(student._id)).toBeTruthy();
    expect(groupFor("class", { classId: "class-1" }).findMember(student._id)).toBeTruthy();
    expect(groupFor("course", { courseId: "course-1" }).findMember(student._id)).toBeTruthy();
    expect(groupFor("course", { courseId: "course-2" }).findMember(student._id)).toBeTruthy();
    expect(mocks.groups).toHaveLength(6);
    expect(mocks.groups.every((group) => group.members.filter((member) => sameId(member.user, student._id)).length === 1)).toBe(true);
  });

  it("synchronizes teachers only to their department, assigned semesters, classes, courses, and staff groups", async () => {
    const teacher = { _id: "teacher-1", role: "teacher" };
    const unrelatedCourse = { _id: "course-unrelated", title: "Unassigned course", courseCode: "X999", semester: 9 };
    mocks.academicProfile.mockResolvedValue({
      kind: "teacher",
      profile: {
        department: "Engineering",
        classes: [{ _id: "class-taught", classCode: "ENG-201-A", semester: 2, courseId: { _id: "course-taught", title: "Networks", courseCode: "ENG201", semester: 2, department: "Engineering" } }],
        courses: [{ _id: "course-led", title: "Systems", courseCode: "ENG202", semester: 4, department: "Engineering" }],
      },
    });

    await ensureUserGroups(teacher);

    expect(groupFor("university").findMember(teacher._id)).toBeTruthy();
    expect(groupFor("department").findMember(teacher._id)).toBeTruthy();
    expect(groupFor("teacher_group").findMember(teacher._id)).toBeTruthy();
    expect(groupFor("class", { classId: "class-taught" }).findMember(teacher._id)).toMatchObject({ adminLevel: "group_admin" });
    expect(groupFor("course", { courseId: "course-taught" }).findMember(teacher._id)).toMatchObject({ adminLevel: "group_admin" });
    expect(groupFor("course", { courseId: "course-led" }).findMember(teacher._id)).toMatchObject({ adminLevel: "group_admin" });
    expect(groupFor("semester", { semester: 2 }).findMember(teacher._id)).toBeTruthy();
    expect(groupFor("semester", { semester: 4 }).findMember(teacher._id)).toBeTruthy();
    expect(groupFor("course", { courseId: unrelatedCourse._id })).toBeUndefined();
  });

  it("removes stale memberships after enrollment and semester changes and safely retries", async () => {
    const student = { _id: "student-2", role: "student" };
    const profile = {
      kind: "student",
      profile: {
        department: "Arts",
        semester: 1,
        classes: [{ _id: "class-old", classCode: "ART-101-A", semester: 1 }],
        enrolledCourses: [{ _id: "course-old", title: "Drawing", courseCode: "ART101", semester: 1 }],
      },
    };
    mocks.academicProfile.mockResolvedValue(profile);
    await ensureUserGroups(student);
    profile.profile.semester = 2;
    profile.profile.classes = [{ _id: "class-new", classCode: "ART-201-A", semester: 2 }];
    profile.profile.enrolledCourses = [{ _id: "course-new", title: "Painting", courseCode: "ART201", semester: 2 }];

    await ensureUserGroups(student);
    await ensureUserGroups(student);

    expect(groupFor("class", { classId: "class-old" }).findMember(student._id)).toBeUndefined();
    expect(groupFor("course", { courseId: "course-old" }).findMember(student._id)).toBeUndefined();
    expect(groupFor("semester", { semester: 1 }).findMember(student._id)).toBeUndefined();
    expect(groupFor("class", { classId: "class-new" }).findMember(student._id)).toBeTruthy();
    expect(groupFor("course", { courseId: "course-new" }).findMember(student._id)).toBeTruthy();
    expect(groupFor("semester", { semester: 2 }).findMember(student._id)).toBeTruthy();
  });

  it("grants administrators access and group-management role on every group type", async () => {
    const admin = { _id: "admin-1", role: "admin" };
    mocks.groups.push(
      makeGroup({ _id: "g-staff", type: "teacher_group", name: "Staff" }),
      makeGroup({ _id: "g-semester", type: "semester", name: "Semester 4" }),
      makeGroup({ _id: "g-course", type: "course", name: "Course" }),
      makeGroup({ _id: "g-class", type: "class", name: "Class" })
    );

    await ensureUserGroups(admin);
    await ensureUserGroups(admin);

    expect(mocks.groups.every((group) => {
      const membership = group.findMember(admin._id);
      return membership?.role === "admin" && membership.adminLevel === "group_admin";
    })).toBe(true);
    expect(mocks.groups.every((group) => group.findMember(admin._id))).toBe(true);
  });

  it("includes teachers in department groups for their assigned courses", async () => {
    const teacher = { _id: "teacher-cross-department", role: "teacher" };
    mocks.academicProfile.mockResolvedValue({
      kind: "teacher",
      profile: {
        department: "Mathematics",
        classes: [],
        courses: [{
          _id: "course-physics",
          title: "Physics",
          courseCode: "PHY101",
          department: "Physics",
          semester: 1,
        }],
      },
    });

    await ensureUserGroups(teacher);

    const physicsDepartment = mocks.departments.find((department) => department.name === "Physics");
    expect(physicsDepartment).toBeTruthy();
    expect(groupFor("department", { departmentId: physicsDepartment._id }).findMember(teacher._id)).toBeTruthy();
    expect(groupFor("teacher_group", { departmentId: physicsDepartment._id }).findMember(teacher._id)).toBeTruthy();
  });

  it("handles missing academic assignments without guessing groups", async () => {
    const student = { _id: "student-no-profile", role: "student" };
    mocks.academicProfile.mockResolvedValue(null);

    await ensureUserGroups(student);

    expect(mocks.groups.map((group) => group.type)).toEqual(["university"]);
    expect(mocks.groups[0].findMember(student._id)).toBeTruthy();
  });
});
