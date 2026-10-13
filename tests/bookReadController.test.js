import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  getSignedEbookUrl: vi.fn(),
}));

const BOOK_ID = "507f1f77bcf86cd799439011";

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
vi.mock("https", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    default: {
      ...actual.default,
      get: mocks.get,
    },
    get: mocks.get,
  };
});

const { default: Book } = await import("../model/Book.js");
const { readEbook } = await import("../controller/BookController.js");

const createResponse = () => ({
  headers: {},
  once: vi.fn(),
  setHeader(name, value) {
    this.headers[name] = value;
  },
  status(code) {
    this.statusCode = code;
    return this;
  },
  end: vi.fn(),
});

const createRequest = () => {
  const request = {
    on: vi.fn((event, handler) => {
      if (event === "error") request.errorHandler = handler;
      return request;
    }),
    setTimeout: vi.fn().mockReturnThis(),
    destroy: vi.fn((error) => {
      if (error) request.errorHandler?.(error);
      return request;
    }),
  };
  return request;
};

describe("readEbook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSignedEbookUrl.mockReturnValue("https://storage.example.test/signed.pdf");
  });

  it("returns a clear 404 when the active book does not exist", async () => {
    Book.findOne.mockResolvedValue(null);
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
      user: { isUniversityVerified: true },
    }, createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      message: "Book not found",
    }));
  });

  it("returns 404 for malformed book IDs without querying the database", async () => {
    const next = vi.fn();

    await readEbook({
      params: { id: "not-an-object-id" },
      user: { isUniversityVerified: true },
    }, createResponse(), next);

    expect(Book.findOne).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      message: "Book not found",
    }));
  });

  it("returns a clear 404 when the book has no PDF reference", async () => {
    Book.findOne.mockResolvedValue({ _id: BOOK_ID, title: "Test book", ebookFile: {} });
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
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
    const request = createRequest();
    mocks.get.mockImplementation((url, options, callback) => {
      callback(upstream);
      return request;
    });
    const req = {
      params: { id: BOOK_ID },
      headers: { range: "bytes=0-7" },
      user: { role: "student", isUniversityVerified: true },
    };
    const res = createResponse();
    const next = vi.fn();

    await readEbook(req, res, next);

    expect(mocks.get).toHaveBeenCalledWith(
      "https://storage.example.test/signed.pdf",
      { headers: { range: "bytes=0-7" } },
      expect.any(Function)
    );
    expect(mocks.getSignedEbookUrl).toHaveBeenCalledWith("private-book-id", {
      resourceType: "raw",
      expiresInSeconds: 120,
    });
    expect(res.headers["Content-Type"]).toBe("application/pdf");
    expect(res.headers["Content-Length"]).toBe("8");
    expect(res.headers["Content-Range"]).toBe("bytes 0-7/100");
    expect(res.headers["Accept-Ranges"]).toBe("bytes");
    expect(res.statusCode).toBe(206);
    expect(upstream.pipe).toHaveBeenCalledWith(res);
    expect(res.once).toHaveBeenCalledWith("close", expect.any(Function));
    expect(request.setTimeout).toHaveBeenCalledWith(15_000, expect.any(Function));
    expect(next).not.toHaveBeenCalled();
  });

  it("streams a full PDF response and advertises byte-range support", async () => {
    Book.findOne.mockResolvedValue({
      title: "Test book",
      ebookFile: { publicId: "private-book-id" },
    });
    const upstream = {
      statusCode: 200,
      headers: { "content-length": "100" },
      pipe: vi.fn(),
      on: vi.fn().mockReturnThis(),
    };
    mocks.get.mockImplementation((url, options, callback) => {
      callback(upstream);
      return createRequest();
    });
    const res = createResponse();
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
      headers: {},
      user: { role: "student", isUniversityVerified: true },
    }, res, next);

    expect(res.statusCode).toBe(200);
    expect(res.headers["Content-Type"]).toBe("application/pdf");
    expect(res.headers["Content-Length"]).toBe("100");
    expect(res.headers["Accept-Ranges"]).toBe("bytes");
    expect(upstream.pipe).toHaveBeenCalledWith(res);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 416 with range headers when Cloudinary rejects an unsatisfiable range", async () => {
    Book.findOne.mockResolvedValue({
      title: "Test book",
      ebookFile: { publicId: "private-book-id" },
    });
    const upstream = {
      statusCode: 416,
      headers: {
        "content-range": "bytes */100",
        "accept-ranges": "bytes",
      },
      resume: vi.fn(),
      pipe: vi.fn(),
    };
    mocks.get.mockImplementation((url, options, callback) => {
      callback(upstream);
      return createRequest();
    });
    const res = createResponse();
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
      headers: { range: "bytes=100-" },
      user: { role: "student", isUniversityVerified: true },
    }, res, next);

    expect(res.statusCode).toBe(416);
    expect(res.headers["Content-Range"]).toBe("bytes */100");
    expect(res.headers["Accept-Ranges"]).toBe("bytes");
    expect(res.headers["Content-Length"]).toBe("0");
    expect(res.end).toHaveBeenCalledOnce();
    expect(upstream.resume).toHaveBeenCalledOnce();
    expect(upstream.pipe).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("uses the Cloudinary resource type stored with the ebook", async () => {
    Book.findOne.mockResolvedValue({
      _id: BOOK_ID,
      title: "Test book",
      ebookFile: { publicId: "legacy-book-id", resourceType: "image" },
    });
    const upstream = {
      statusCode: 200,
      headers: {},
      pipe: vi.fn(),
      on: vi.fn().mockReturnThis(),
    };
    mocks.get.mockImplementation((url, options, callback) => {
      callback(upstream);
      return createRequest();
    });

    await readEbook({
      params: { id: BOOK_ID },
      headers: {},
      user: { role: "student", isUniversityVerified: true },
    }, createResponse(), vi.fn());

    expect(mocks.getSignedEbookUrl).toHaveBeenCalledWith("legacy-book-id", {
      resourceType: "image",
      expiresInSeconds: 120,
    });
  });

  it("rejects invalid stored Cloudinary references without contacting storage", async () => {
    Book.findOne.mockResolvedValue({
      _id: BOOK_ID,
      title: "Test book",
      ebookFile: { publicId: "https://res.cloudinary.com/example/book.pdf", resourceType: "raw" },
    });
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
      headers: {},
      user: { role: "student", isUniversityVerified: true },
    }, createResponse(), next);

    expect(mocks.getSignedEbookUrl).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 500,
      message: "PDF storage reference is invalid.",
    }));
  });

  it("times out Cloudinary retrieval and returns a gateway error", async () => {
    Book.findOne.mockResolvedValue({
      _id: BOOK_ID,
      title: "Test book",
      ebookFile: { publicId: "private-book-id", resourceType: "raw" },
    });
    const request = createRequest();
    mocks.get.mockReturnValue(request);
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
      headers: {},
      user: { role: "student", isUniversityVerified: true },
    }, createResponse(), next);

    const [, onTimeout] = request.setTimeout.mock.calls[0];
    onTimeout();

    expect(request.destroy).toHaveBeenCalledWith(expect.objectContaining({ code: "ETIMEDOUT" }));
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 502,
      message: "Failed to retrieve PDF from storage.",
    }));
  });

  it("cancels the Cloudinary request when the client disconnects", async () => {
    Book.findOne.mockResolvedValue({
      _id: BOOK_ID,
      title: "Test book",
      ebookFile: { publicId: "private-book-id" },
    });
    const request = createRequest();
    mocks.get.mockReturnValue(request);
    const res = createResponse();
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
      headers: {},
      user: { role: "student", isUniversityVerified: true },
    }, res, next);

    const [, onClose] = res.once.mock.calls[0];
    onClose();

    expect(request.destroy).toHaveBeenCalledOnce();
    expect(next).not.toHaveBeenCalled();
  });

  it("returns a generic 404 when the private storage object is missing", async () => {
    Book.findOne.mockResolvedValue({
      _id: BOOK_ID,
      title: "Test book",
      ebookFile: { publicId: "private-book-id" },
    });
    const upstream = {
      statusCode: 404,
      resume: vi.fn(),
    };
    mocks.get.mockImplementation((url, options, callback) => {
      callback(upstream);
      return createRequest();
    });
    const next = vi.fn();
    const res = createResponse();

    await readEbook({
      params: { id: BOOK_ID },
      headers: {},
      user: { isUniversityVerified: true },
    }, res, next);

    expect(upstream.resume).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      message: "PDF file is unavailable in storage.",
    }));
  });

  it.each([
    [401, 502],
    [403, 502],
    [500, 502],
    [503, 502],
    [429, 503],
  ])(
    "maps Cloudinary HTTP %i to UniCORE HTTP %i without confusing it with user authentication",
    async (statusCode, expectedStatus) => {
      Book.findOne.mockResolvedValue({
        _id: BOOK_ID,
        title: "Test book",
        ebookFile: { publicId: "private-book-id" },
      });
      const upstream = {
        statusCode,
        headers: statusCode === 429 ? { "retry-after": "30" } : {},
        resume: vi.fn(),
      };
      mocks.get.mockImplementation((url, options, callback) => {
        callback(upstream);
        return createRequest();
      });
      const next = vi.fn();
      const res = createResponse();

      await readEbook({
        params: { id: BOOK_ID },
        headers: {},
        user: { isUniversityVerified: true },
      }, res, next);

      expect(upstream.resume).toHaveBeenCalledOnce();
      expect(next).toHaveBeenCalledWith(expect.objectContaining({
        statusCode: expectedStatus,
      }));
      if (statusCode === 429) {
        expect(res.headers["Retry-After"]).toBe("30");
        expect(next).toHaveBeenCalledWith(expect.objectContaining({
          message: "PDF storage is temporarily unavailable.",
        }));
      } else {
        expect(next).toHaveBeenCalledWith(expect.objectContaining({
          message: "Failed to retrieve PDF from storage.",
        }));
      }
    }
  );

  it("maps Cloudinary network failures to a gateway error", async () => {
    Book.findOne.mockResolvedValue({
      _id: BOOK_ID,
      title: "Test book",
      ebookFile: { publicId: "private-book-id" },
    });
    const request = createRequest();
    mocks.get.mockReturnValue(request);
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
      headers: {},
      user: { role: "student", isUniversityVerified: true },
    }, createResponse(), next);

    request.errorHandler(Object.assign(new Error("network error"), { code: "ECONNRESET" }));

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 502,
      message: "Failed to retrieve PDF from storage.",
    }));
  });

  it("keeps university verification enforced before looking up the book", async () => {
    const next = vi.fn();

    await readEbook({
      params: { id: BOOK_ID },
      user: { isUniversityVerified: false },
    }, createResponse(), next);

    expect(Book.findOne).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 403,
      message: "University verification required",
    }));
  });
});
