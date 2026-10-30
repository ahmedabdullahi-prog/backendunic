import { beforeEach, describe, expect, it, vi } from "vitest";

const { classFind, teacherFindOne, studentFind } = vi.hoisted(() => ({
  classFind: vi.fn(),
  teacherFindOne: vi.fn(),
  studentFind: vi.fn(),
}));

vi.mock("../model/class.js", () => ({
  default: { find: classFind },
}));
vi.mock("../model/course.js", () => ({ default: {} }));
vi.mock("../model/Teacher.js", () => ({
  default: { findOne: teacherFindOne },
}));
vi.mock("../model/User.js", () => ({ default: {} }));
vi.mock("../model/Registry.js", () => ({ default: {} }));
vi.mock("../model/UniversityStudent.js", () => ({
  default: { find: studentFind },
}));
vi.mock("../services/groupProvisioning.js", () => ({
  ensureUserGroups: vi.fn(),
}));

const { getTeacherDashboard } = await import("../controller/TeacherController.js");

describe("teacher dashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    classFind.mockReturnValue({
      populate: vi.fn().mockResolvedValue([]),
    });
    studentFind.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    });
  });

  it("uses the authenticated Teacher document id for its data queries", async () => {
    const responsePayload = new Promise((resolve, reject) => {
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(resolve),
      };
      const next = vi.fn(reject);
      getTeacherDashboard(
        { user: { _id: "teacher-id", userId: "linked-user-id" } },
        res,
        next,
      );
    });

    const payload = await responsePayload;

    expect(classFind).toHaveBeenCalledWith({ teacherId: "teacher-id" });
    expect(teacherFindOne).not.toHaveBeenCalled();
    expect(payload.status).toBe("success");
  });
});
