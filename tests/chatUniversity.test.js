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
const ADMIN_ID = "507f1f77bcf86cd799439013";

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

const registryFor = (
  userId,
  universityId,
  institutionId = "UNISO",
  role = "student",
  extra = {}
) => ({
  _id: `registry-${userId}`,
  universityId,
  institutionId,
  role,
  status: "active",
  isClaimed: true,
  claimedBy: userId,
  ...extra,
});

describe("chat university affiliation from the Registry collection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureRecords();
  });

  it.each([
    ["student to student", "student", "student"],
    ["student to teacher", "student", "teacher"],
    ["teacher to student", "teacher", "student"],
    ["teacher to teacher", "teacher", "teacher"],
  ])("allows %s using the canonical institution ID", async (_label, firstRole, secondRole) => {
    const firstId = firstRole === "student" ? STUDENT_ID : TEACHER_ID;
    const secondId = secondRole === "student" ? OTHER_STUDENT_ID : ADMIN_ID;
    configureRecords({
      users: [
        { _id: firstId, role: firstRole },
        { _id: secondId, role: secondRole },
      ],
      registries: [
        registryFor(firstId, `ID-${firstId}`, "UNISO", firstRole),
        registryFor(secondId, `ID-${secondId}`, "UNISO", secondRole),
      ],
    });

    await expect(hasSameUniversityUsers([firstId, secondId])).resolves.toBe(true);
  });

  it("uses a verified Registry claim without requiring user university fields", async () => {
    configureRecords({
      users: [{ _id: STUDENT_ID, role: "student" }],
      registries: [registryFor(STUDENT_ID, "CS-001")],
    });

    await expect(resolveCanonicalUniversityIds([STUDENT_ID]))
      .resolves.toEqual(new Map([[STUDENT_ID, "UNISO"]]));
    expect(mocks.userFind.mock.results[0].value.select)
      .toHaveBeenCalledWith("_id role registryId registryModel");
  });

  it("uses linked academic and Registry records when the user has no university ID", async () => {
    configureRecords({
      users: [{
        _id: STUDENT_ID,
        role: "student",
        registryId: "student-record-1",
        registryModel: "UniversityStudent",
      }],
      students: [{
        _id: "student-record-1",
        userId: STUDENT_ID,
        registryId: "registry-student",
      }],
      registries: [{
        _id: "registry-student",
        universityId: "CS-001",
        institutionId: "UNISO",
        role: "student",
        status: "active",
        isClaimed: true,
        claimedBy: null,
      }],
    });

    await expect(resolveCanonicalUniversityIds([STUDENT_ID]))
      .resolves.toEqual(new Map([[STUDENT_ID, "UNISO"]]));
  });

  it("allows an authenticated admin to use chat without a student registry record", async () => {
    configureRecords({
      users: [
        { _id: ADMIN_ID, role: "admin" },
        { _id: STUDENT_ID, role: "student" },
      ],
      registries: [registryFor(STUDENT_ID, "CS-001")],
    });

    await expect(hasSameUniversityUsers([ADMIN_ID, STUDENT_ID])).resolves.toBe(true);
  });

  it("does not grant admins access to a conversation unless they are a participant", async () => {
    configureRecords({
      users: [
        { _id: ADMIN_ID, role: "admin" },
        { _id: STUDENT_ID, role: "student" },
        { _id: OTHER_STUDENT_ID, role: "student" },
      ],
      registries: [
        registryFor(STUDENT_ID, "CS-001"),
        registryFor(OTHER_STUDENT_ID, "CS-002", "OTHER-UNIVERSITY"),
      ],
    });

    await expect(hasSameUniversityUsers([ADMIN_ID, STUDENT_ID, OTHER_STUDENT_ID]))
      .resolves.toBe(false);
  });

  it("denies an unclaimed Registry record", async () => {
    configureRecords({
      users: [{ _id: STUDENT_ID, role: "student" }],
      registries: [registryFor(STUDENT_ID, "CS-001", "UNISO", "student", {
        isClaimed: false,
        claimedBy: null,
      })],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID])).resolves.toBe(false);
  });

  it("denies a user without a Registry record even if Users contains legacy university fields", async () => {
    configureRecords({
      users: [{
        _id: STUDENT_ID,
        role: "student",
        universityId: "CS-001",
        isUniversityVerified: true,
      }],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID])).resolves.toBe(false);
  });

  it("denies duplicate Registry records instead of selecting an arbitrary affiliation", async () => {
    configureRecords({
      users: [{ _id: STUDENT_ID, role: "student" }],
      registries: [
        registryFor(STUDENT_ID, "CS-001"),
        { ...registryFor(STUDENT_ID, "CS-001"), _id: "registry-duplicate" },
      ],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID])).resolves.toBe(false);
  });

  it("denies missing institution IDs, inactive records, and records claimed by another user", async () => {
    configureRecords({
      users: [
        { _id: STUDENT_ID, role: "student" },
        { _id: OTHER_STUDENT_ID, role: "student" },
      ],
      registries: [
        registryFor(STUDENT_ID, "CS-001", "", "student"),
        registryFor(OTHER_STUDENT_ID, "CS-002", "UNISO", "student", {
          status: "inactive",
          claimedBy: ADMIN_ID,
        }),
      ],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID, OTHER_STUDENT_ID])).resolves.toBe(false);
  });

  it("denies cross-institution chats and unknown user IDs", async () => {
    configureRecords({
      users: [
        { _id: STUDENT_ID, role: "student" },
        { _id: OTHER_STUDENT_ID, role: "student" },
      ],
      registries: [
        registryFor(STUDENT_ID, "CS-001", "UNISO"),
        registryFor(OTHER_STUDENT_ID, "CS-002", "OTHER-UNIVERSITY"),
      ],
    });

    await expect(hasSameUniversityUsers([STUDENT_ID, OTHER_STUDENT_ID])).resolves.toBe(false);
    await expect(hasSameUniversityUsers([STUDENT_ID, "unknown-user"])).resolves.toBe(false);
  });
});
