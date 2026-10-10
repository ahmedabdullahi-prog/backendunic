import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  getSignedEbookUrl: vi.fn(),
}));

vi.mock("../model/Book.js", () => ({
  default: { findOne: vi.fn() },
}));
vi.mock("../utils/cloudinaryFiles.js", () => ({
  uploadCoverImage: vi.fn(),
  uploadEbookFile: vi.fn(),
  deleteCloudinaryResource: vi.fn(),
  getSignedEbookUrl: mocks.getSignedEbookUrl,
}));
vi.mock("../socket/socketEmitter.js", () => ({
  socketEmitter: {},
}));
vi.mock("https", () => ({
  get: mocks.get,
}));

const { default: Book } = await import("../model/Book.js");
const { readEbook } = await import("../controller/BookController.js");

const createResponse = () => ({
  headers: {},
  setHeader(name, value) {
    this.headers[name] = value;
  },
  status(code) {
    this.statusCode = code;
    return this;
  },
});

describe("readEbook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSignedEbookUrl.mockReturnValue("https://storage.example.test/signed.pdf");
  });

  it("returns a clear 404 when the active book does not exist", async () => {
    Book.findOne.mockResolvedValue(null);
    const next = vi.fn();

    await readEbook({
      params: { id: "missing-book" },
      user: { isUniversityVerified: true },
    }, createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      message: "Book not found",
    }));
  });

  it("returns a clear 404 when the book has no PDF reference", async () => {
    Book.findOne.mockResolvedValue({ title: "Test book", ebookFile: {} });
    const next = vi.fn();

    await readEbook({
      params: { id: "book-without-pdf" },
      user: { isUniversityVerified: true },
    }, createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      message: "No PDF available for this book",
    }));
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("streams authorized PDF bytes and forwards range responses", async () => {
    Book.findOne.mockResolvedValue({
      title: "Test book",
      ebookFile: { publicId: "private-book-id" },
    });
    const upstream = {
      statusCode: 206,
      headers: {
        "content-length": "8",
        "content-range": "bytes 0-7/100",
        "accept-ranges": "bytes",
      },
      pipe: vi.fn(),
      on: vi.fn().mockReturnThis(),
    };
    mocks.get.mockImplementation((url, options, callback) => {
      callback(upstream);
      return { on: vi.fn() };
    });
    const req = {
      params: { id: "book-id" },
      headers: { range: "bytes=0-7" },
      user: { isUniversityVerified: true },
    };
    const res = createResponse();
    const next = vi.fn();

    await readEbook(req, res, next);

    expect(mocks.get).toHaveBeenCalledWith(
      "https://storage.example.test/signed.pdf",
      { headers: { range: "bytes=0-7" } },
      expect.any(Function)
    );
    expect(res.headers["Content-Type"]).toBe("application/pdf");
    expect(res.headers["Content-Length"]).toBe("8");
    expect(res.headers["Content-Range"]).toBe("bytes 0-7/100");
    expect(res.headers["Accept-Ranges"]).toBe("bytes");
    expect(res.statusCode).toBe(206);
    expect(upstream.pipe).toHaveBeenCalledWith(res);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns a generic 404 when the private storage object is missing", async () => {
    Book.findOne.mockResolvedValue({
      title: "Test book",
      ebookFile: { publicId: "private-book-id" },
    });
    const upstream = {
      statusCode: 404,
      resume: vi.fn(),
    };
    mocks.get.mockImplementation((url, options, callback) => {
      callback(upstream);
      return { on: vi.fn() };
    });
    const next = vi.fn();

    await readEbook({
      params: { id: "book-id" },
      headers: {},
      user: { isUniversityVerified: true },
    }, createResponse(), next);

    expect(upstream.resume).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      message: "PDF file is unavailable in storage.",
    }));
  });

  it("returns a generic upstream failure for non-missing storage errors", async () => {
    Book.findOne.mockResolvedValue({
      title: "Test book",
      ebookFile: { publicId: "private-book-id" },
    });
    const upstream = {
      statusCode: 403,
      resume: vi.fn(),
    };
    mocks.get.mockImplementation((url, options, callback) => {
      callback(upstream);
      return { on: vi.fn() };
    });
    const next = vi.fn();

    await readEbook({
      params: { id: "book-id" },
      headers: {},
      user: { isUniversityVerified: true },
    }, createResponse(), next);

    expect(upstream.resume).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 502,
      message: "Failed to retrieve PDF from storage.",
    }));
  });

  it("keeps university verification enforced before looking up the book", async () => {
    const next = vi.fn();

    await readEbook({
      params: { id: "book-id" },
      user: { isUniversityVerified: false },
    }, createResponse(), next);

    expect(Book.findOne).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 403,
      message: "University verification required",
    }));
  });
});
