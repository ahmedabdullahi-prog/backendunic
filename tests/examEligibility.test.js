import { beforeEach, describe, expect, it, vi } from "vitest";

const { classFindById, studentFindOne, syncSingleExamStatus } = vi.hoisted(() => ({
  classFindById: vi.fn(),
  studentFindOne: vi.fn(),
  syncSingleExamStatus: vi.fn(),
}));

vi.mock("../model/class.js", () => ({ default: { findById: classFindById } }));
vi.mock("../model/UniversityStudent.js", () => ({
  default: { findOne: studentFindOne },
}));
vi.mock("../services/Examlifecycle.service.js", () => ({
  syncSingleExamStatus,
}));

const {
  assertExamCurrentlyEnterable,
  assertStudentEnrolledInExam,
  resolveStudentRecord,
} = await import("../services/examEligibility.service.js");

const queryResult = (value) => ({
  select: () => ({ lean: async () => value }),
});

describe("student exam eligibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    studentFindOne.mockReturnValue(queryResult({ _id: "student-record-1" }));
    syncSingleExamStatus.mockResolvedValue(undefined);
  });

  it("resolves the student record from the authenticated user link", async () => {
    const student = await resolveStudentRecord({
      _id: "user-1",
      registryId: null,
      registryModel: null,
    });
    expect(student._id).toBe("student-record-1");
    expect(studentFindOne).toHaveBeenCalledWith({ userId: "user-1" });
  });

  it("requires an active student enrolled in the active exam class", async () => {
    await expect(
      assertStudentEnrolledInExam(
        { _id: "user-1", role: "student", status: "active" },
        {
          classId: {
            status: "active",
            students: ["student-record-1"],
          },
        },
      ),
    ).resolves.toEqual({ _id: "student-record-1" });

    await expect(
      assertStudentEnrolledInExam(
        { _id: "user-1", role: "teacher", status: "active" },
        { classId: { status: "active", students: ["student-record-1"] } },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      assertStudentEnrolledInExam(
        { _id: "user-1", role: "student", status: "active" },
        { classId: { status: "active", students: ["another-student"] } },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("requires active class status when the class is loaded from storage", async () => {
    classFindById.mockReturnValue(queryResult({
      status: "completed",
      students: ["student-record-1"],
    }));
    await expect(
      assertStudentEnrolledInExam(
        { _id: "user-1", role: "student", status: "active" },
        { classId: "class-1" },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("rejects non-enterable exams and out-of-window times", async () => {
    const exam = {
      status: "paused",
      availableFrom: new Date("2025-01-01"),
      availableUntil: new Date("2027-01-01"),
    };
    await expect(assertExamCurrentlyEnterable(exam)).rejects.toMatchObject({
      statusCode: 403,
    });

    exam.status = "active";
    await expect(
      assertExamCurrentlyEnterable(exam, new Date("2028-01-01")),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
