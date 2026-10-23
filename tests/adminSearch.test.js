import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { find: vi.fn() },
  registry: { find: vi.fn() },
  book: { find: vi.fn() },
  seat: { find: vi.fn() },
  course: { find: vi.fn(), findById: vi.fn() },
  department: { find: vi.fn(), findById: vi.fn() },
  classModel: { find: vi.fn(), findById: vi.fn() },
  exam: { find: vi.fn(), findById: vi.fn() },
  borrow: { find: vi.fn() },
  bookReservation: { find: vi.fn() },
  reservation: { find: vi.fn() },
  universityStudent: { find: vi.fn(), findById: vi.fn() },
  submission: { find: vi.fn(), findById: vi.fn() },
}));

vi.mock("../model/User.js", () => ({ default: mocks.user }));
vi.mock("../model/Registry.js", () => ({ default: mocks.registry }));
vi.mock("../model/Book.js", () => ({ default: mocks.book }));
vi.mock("../model/Seat.js", () => ({ default: mocks.seat }));
vi.mock("../model/course.js", () => ({ default: mocks.course }));
vi.mock("../model/Department.js", () => ({ default: mocks.department }));
vi.mock("../model/class.js", () => ({ default: mocks.classModel }));
vi.mock("../model/Exam.js", () => ({ default: mocks.exam }));
vi.mock("../model/Borrow.js", () => ({ default: mocks.borrow }));
vi.mock("../model/BookReservation.js", () => ({ default: mocks.bookReservation }));
vi.mock("../model/Reservation.js", () => ({ default: mocks.reservation }));
vi.mock("../model/UniversityStudent.js", () => ({ default: mocks.universityStudent }));
vi.mock("../model/Submission.js", () => ({ default: mocks.submission }));

const { getAdminSearchDetail, searchAdminData } = await import("../controller/adminSearchController.js");

const query = (records) => {
  const chain = {
    select: () => chain,
    limit: () => chain,
    sort: () => chain,
    populate: () => chain,
    lean: () => Promise.resolve(records),
  };
  return chain;
};

const response = () => ({
  status: vi.fn(function status() { return this; }),
  json: vi.fn(function json(body) { this.body = body; return this; }),
});

describe("admin global search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const student = {
      _id: "507f1f77bcf86cd799439011",
      name: "Amina Hassan",
      email: "amina@example.test",
      universityId: "UNI-10",
    };
    mocks.user.find.mockImplementation((filter) => query(filter.role === "student" ? [student] : []));
    mocks.registry.find.mockReturnValue(query([]));
    mocks.book.find.mockReturnValue(query([]));
    mocks.seat.find.mockReturnValue(query([]));
    mocks.course.find.mockReturnValue(query([]));
    mocks.department.find.mockReturnValue(query([]));
    mocks.classModel.find.mockReturnValue(query([]));
    mocks.exam.find.mockReturnValue(query([]));
    mocks.borrow.find.mockReturnValue(query([]));
    mocks.bookReservation.find.mockReturnValue(query([]));
    mocks.reservation.find.mockReturnValue(query([]));
    mocks.universityStudent.find.mockReturnValue(query([]));
    mocks.submission.find.mockReturnValue(query([]));
  });

  it("returns limited, categorized user results without private account fields", async () => {
    const req = { query: { q: "Ami" } };
    const res = response();

    await searchAdminData(req, res, vi.fn());

    expect(res.body.categories).toEqual([
      {
        name: "Students",
        items: [{
          id: "507f1f77bcf86cd799439011",
          label: "Amina Hassan",
          description: "amina@example.test · UNI-10",
          href: "/admin/users/507f1f77bcf86cd799439011",
        }],
      },
    ]);
    expect(mocks.user.find).toHaveBeenCalledWith(expect.objectContaining({
      $or: expect.arrayContaining([
        { name: expect.any(RegExp) },
        { email: expect.any(RegExp) },
      ]),
      role: "student",
    }));
    expect(mocks.user.find.mock.calls[0][0].$or[0].name.source).toBe("Ami");
  });

  it("does not query when the trimmed search term is shorter than two characters", async () => {
    const res = response();
    await searchAdminData({ query: { q: " " } }, res, vi.fn());

    expect(res.body).toEqual({ categories: [] });
    expect(mocks.user.find).not.toHaveBeenCalled();
    expect(mocks.book.find).not.toHaveBeenCalled();
  });

  it("does not reveal unpublished student scores in result details", async () => {
    const submission = {
      studentId: { name: "Amina Hassan", universityId: "UNI-10" },
      examId: { title: "Midterm" },
      status: "graded",
      totalScore: 98,
      totalMaxMarks: 100,
      resultsVisible: false,
    };
    const chain = {
      populate: () => chain,
      select: () => chain,
      lean: () => Promise.resolve(submission),
    };
    mocks.submission.findById.mockReturnValue(chain);

    const res = response();
    await getAdminSearchDetail({
      params: { type: "results", id: "507f1f77bcf86cd799439011" },
    }, res, vi.fn());

    expect(res.body.fields.find((field) => field.label === "Score").value).toBe("Not published");
    expect(res.body.fields.map((field) => field.label)).not.toContain("Answers");
  });
});
