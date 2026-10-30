import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userFind: vi.fn(),
  registryFind: vi.fn(),
  studentFind: vi.fn(),
  teacherFind: vi.fn(),
}));

vi.mock("../model/User.js", () => ({ default: { find: mocks.userFind } }));
vi.mock("../model/Registry.js", () => ({ default: { find: mocks.registryFind } }));
vi.mock("../model/UniversityStudent.js", () => ({ default: { find: mocks.studentFind } }));
vi.mock("../model/Teacher.js", () => ({ default: { find: mocks.teacherFind } }));

const { hasSameUniversityUsers, resolveCanonicalUniversityIds } = await import(
  "../services/chatUniversity.js"
);

const STUDENT_ID = "507f191e810c19729de860ea";
const OTHER_STUDENT_ID = "507f1f77bcf86cd799439011";
const TEACHER_ID = "507f1f77bcf86cd799439012";
const STAFF_ID = "507f1f77bcf86cd799439013";

const makeQuery = (result) => ({
  select: vi.fn().mockReturnThis(),
  lean: vi.fn().mockResolvedValue(result),
});

const configureRecords = ({ users = [], registries = [], students = [], teachers = [] } = {}) => {
  mocks.userFind.mockReturnValue(makeQuery(users));
  mocks.registryFind.mockReturnValue(makeQuery(registries));
  mocks.studentFind.mockReturnValue(makeQuery(students));
  mocks.teacherFind.mockReturnValue(makeQuery(teachers));
};

const registryFor = (userId, universityId, institutionId = "UNISO", extra = {}) => ({
  _id: `registry-${userId}`,
  universityId,
  institutionId,
  role: "student",
  status: "active",
  isClaimed: true,
  claimedBy: userId,
  ...extra,
});

describe("canonical chat university affiliation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureRecords();
  });

  it.each([
    ["student to student", "student", "student"],
    ["student to teacher", "student", "teacher"],
    ["teacher to student", "teacher", "student"],
    ["teacher to teacher", "teacher", "teacher"],
  ])("allows %s using the same institution, not equal student IDs", async (_label, firstRole, secondRole) => {
    const firstId = firstRole === "student" ? STUDENT_ID : TEACHER_ID;
    const secondId = secondRole === "student" ? OTHER_STUDENT_ID : STAFF_ID;
    configureRecords({
      users: [
        { _id: firstId, role: firstRole, universityId: `ID-${firstId}`, isUniversityVerified: true },
        { _id: secondId, role: secondRole, universityId: `ID-${secondId}`, isUniversityVerified: true },
      ],
      registries: [
        registryFor(firstId, `ID-${firstId}`, "UNISO", { role: firstRole }),
        registryFor(secondId, `ID-${secondId}`, "UNISO", { role: secondRole }),
      ],
    });

    await expect(hasSameUniversityUsers([firstId, secondId])).resolves.toBe(true);
  });

  it("resolves legacy verified user IDs through their claimed registry rows", async () => {
    configureRecords({
      users: [
        { _id: STUDENT_ID, universityId: " cs-001 ", isUniversityVerified: true },
        { _id: OTHER_STUDENT_ID, universityId: "CS-002", isUniversityVerified: true },
      ],
      registries: [
        registryFor(STUDENT_ID, "CS-001", undefined, { claimedBy: null }),
        registryFor(OTHER_STUDENT_ID, "CS-002", undefined, { claimedBy: null }),
      ],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID, OTHER_STUDENT_ID])).resolves.toBe(true);
  });

  it("uses a linked academic record when a legacy user has no university ID", async () => {
    configureRecords({
      users: [{ _id: STUDENT_ID, registryId: "student-record-1", registryModel: "UniversityStudent" }],
      students: [{
        _id: "student-record-1",
        userId: STUDENT_ID,
        registryId: "registry-student",
      }],
      registries: [{
        _id: "registry-student",
        universityId: "CS-001",
        status: "active",
        isClaimed: true,
        claimedBy: null,
      }],
    });

    await expect(resolveCanonicalUniversityIds([STUDENT_ID]))
      .resolves.toEqual(new Map([[STUDENT_ID, "UNISO"]]));
  });

  it("allows authorized university staff with a claimed registry affiliation", async () => {
    configureRecords({
      users: [{ _id: STAFF_ID, role: "admin", registryId: "teacher-record-1" }],
      teachers: [{
        _id: "teacher-record-1",
        userId: STAFF_ID,
        registryId: "registry-staff",
      }],
      registries: [{
        _id: "registry-staff",
        universityId: "STAFF-001",
        status: "active",
        isClaimed: true,
        claimedBy: STAFF_ID,
      }],
    });

    await expect(hasSameUniversityUsers([STAFF_ID])).resolves.toBe(true);
  });

  it("denies users with missing IDs and no verified registry relationship", async () => {
    configureRecords({
      users: [
        { _id: STUDENT_ID, role: "student" },
        { _id: OTHER_STUDENT_ID, role: "student", universityId: "CS-002" },
      ],
      registries: [registryFor(OTHER_STUDENT_ID, "CS-002")],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID, OTHER_STUDENT_ID])).resolves.toBe(false);
  });

  it("denies records from different canonical institutions", async () => {
    configureRecords({
      users: [
        { _id: STUDENT_ID, universityId: "CS-001", isUniversityVerified: true },
        { _id: OTHER_STUDENT_ID, universityId: "CS-002", isUniversityVerified: true },
      ],
      registries: [
        registryFor(STUDENT_ID, "CS-001", "UNISO"),
        registryFor(OTHER_STUDENT_ID, "CS-002", "OTHER-UNIVERSITY"),
      ],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID, OTHER_STUDENT_ID])).resolves.toBe(false);
  });

  it("does not grant administrators an affiliation without a verified registry link", async () => {
    configureRecords({
      users: [{ _id: STAFF_ID, role: "admin", universityId: "STAFF-001" }],
      registries: [registryFor(STAFF_ID, "STAFF-001", "UNISO", {
        isClaimed: false,
        claimedBy: null,
      })],
    });

    await expect(hasSameUniversityUsers([STAFF_ID])).resolves.toBe(false);
  });

  it("denies inactive, unclaimed records and registry links owned by another user", async () => {
    configureRecords({
      users: [
        { _id: STUDENT_ID, universityId: "CS-001", isUniversityVerified: true },
        { _id: OTHER_STUDENT_ID, universityId: "CS-002", isUniversityVerified: true },
      ],
      registries: [
        registryFor(STUDENT_ID, "CS-001", "UNISO", { status: "inactive" }),
        registryFor(OTHER_STUDENT_ID, "CS-002", "UNISO", {
          isClaimed: false,
          claimedBy: STAFF_ID,
        }),
      ],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID, OTHER_STUDENT_ID])).resolves.toBe(false);
  });
});
