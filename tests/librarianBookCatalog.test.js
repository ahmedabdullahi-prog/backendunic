import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  book: {
    find: vi.fn(),
    countDocuments: vi.fn(),
    aggregate: vi.fn(),
    findById: vi.fn(),
  },
}));

vi.mock("../model/Book.js", () => ({ default: mocks.book }));
vi.mock("../utils/cloudinaryFiles.js", () => ({
  uploadCoverImage: vi.fn(),
  uploadEbookFile: vi.fn(),
  deleteCloudinaryResource: vi.fn(),
  getSignedEbookUrl: vi.fn(),
}));
vi.mock("../socket/socketEmitter.js", () => ({ socketEmitter: {} }));

import { getBook, listBooks } from "../controller/BookController.js";

const response = () => ({
  json: vi.fn(),
  status: vi.fn().mockReturnThis(),
});

describe("librarian physical book catalogue", () => {
  beforeEach(() => vi.clearAllMocks());

  it("limits librarian searches and counts to physical and combined-format books", async () => {
    const query = {
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([{ _id: "book-id", format: "physical" }]),
    };
    mocks.book.find.mockReturnValue(query);
    mocks.book.countDocuments.mockResolvedValue(1);
    mocks.book.aggregate.mockResolvedValue([{ total: 1, physical: 1, both: 0 }]);
    const res = response();

    await listBooks(
      { query: { search: "systems" }, user: { role: "librarian" } },
      res,
      vi.fn()
    );

    expect(mocks.book.find).toHaveBeenCalledWith(expect.objectContaining({
      format: { $in: ["physical", "both"] },
      $or: expect.any(Array),
    }));
    expect(mocks.book.aggregate).toHaveBeenCalledWith([
      expect.objectContaining({
        $match: expect.objectContaining({ format: { $in: ["physical", "both"] } }),
      }),
      expect.any(Object),
    ]);
  });

  it("does not reveal an ebook through the librarian detail route", async () => {
    mocks.book.findById.mockResolvedValue({ _id: "ebook-id", format: "ebook" });
    const next = vi.fn();

    await getBook(
      { params: { id: "ebook-id" }, user: { role: "librarian" } },
      response(),
      next
    );

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
  });
});
