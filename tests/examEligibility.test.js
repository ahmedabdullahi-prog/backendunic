import { beforeEach, describe, expect, it, vi } from "vitest";

const { classFindById, syncSingleExamStatus } = vi.hoisted(() => ({
  classFindById: vi.fn(),
  syncSingleExamStatus: vi.fn(),
}));

vi.mock("../model/class.js", () => ({ default: { findById: classFindById } }));
vi.mock("../services/Examlifecycle.service.js", () => ({
  syncSingleExamStatus,
}));

const {
  assertExamCurrentlyEnterable,
  assertStudentCanAccessExam,
} = await import("../services/examEligibility.service.js");

const queryResult = (value) => ({
  select: () => ({ lean: async () => value }),
});

describe("student exam access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    syncSingleExamStatus.mockResolvedValue(undefined);
  });

  it("allows an active student who is absent from the active class roster", async () => {
    await expect(
      assertStudentCanAccessExam(
        { _id: "user-1", role: "student", status: "active" },
        { classId: { status: "active", students: [] } },
      ),
    ).resolves.toBeUndefined();
    expect(classFindById).not.toHaveBeenCalled();
  });

  it("continues to require an authenticated active student", async () => {
    await expect(
      assertStudentCanAccessExam(null, { classId: { status: "active" } }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      assertStudentCanAccessExam(
        { _id: "user-1", role: "teacher", status: "active" },
        { classId: { status: "active" } },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      assertStudentCanAccessExam(
        { _id: "user-1", role: "student", status: "inactive" },
        { classId: { status: "active" } },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("continues to require an active exam class", async () => {
    await expect(
      assertStudentCanAccessExam(
        { _id: "user-1", role: "student", status: "active" },
        { classId: { status: "completed" } },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    classFindById.mockReturnValue(queryResult({ status: "completed" }));
    await expect(
      assertStudentCanAccessExam(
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
