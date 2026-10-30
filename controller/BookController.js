import fs from "fs";
import https from "node:https";
import mongoose from "mongoose";
import Book from "../model/Book.js";
import { AppError } from "../utils/AppError.js";
import {
  uploadCoverImage,
  uploadEbookFile,
  deleteCloudinaryResource,
  getSignedEbookUrl,
} from "../utils/cloudinaryFiles.js";
import { socketEmitter } from "../socket/socketEmitter.js";

const cloudinaryAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 50,
  timeout: 30_000,
});

const escapeRegex = (s = "") => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const clearBookCache = async () => {};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Upload cover + ebook files (if present on req.files) to Cloudinary.
 * Returns { coverImage, ebookFile } shaped to match the Book schema —
 * only the keys that were actually uploaded are included.
 */
const uploadIncomingFiles = async (files) => {
  const result = {};

  if (files?.coverImage?.[0]) {
    const f = files.coverImage[0];
    const buf = f.buffer || (f.path ? fs.readFileSync(f.path) : null);
    if (buf) {
      const r = await uploadCoverImage(buf);
      result.coverImage = { url: r.secure_url, publicId: r.public_id };
    }
    if (f.path) fs.unlink(f.path, () => {});
  }

  if (files?.ebookFile?.[0]) {
    const f = files.ebookFile[0];
    const buf = f.buffer || (f.path ? fs.readFileSync(f.path) : null);
    if (buf) {
      const r = await uploadEbookFile(buf);
      result.ebookFile = { publicId: r.public_id, resourceType: r.resource_type };
    }
    if (f.path) fs.unlink(f.path, () => {});
  }

  return result;
};

/**
 * Best-effort cleanup of anything we just uploaded to Cloudinary, used when
 * the DB write after an upload fails. Fire-and-forget style like the
 * original deleteFile(), but async under the hood.
 */
const cleanupUploaded = ({ coverImage, ebookFile }) => {
  if (coverImage?.publicId) deleteCloudinaryResource(coverImage.publicId, "image", "upload");
  if (ebookFile?.publicId) deleteCloudinaryResource(ebookFile.publicId, "raw", "authenticated");
};

// Fields the admin form is allowed to write directly (everything except
// coverImage/ebookFile, which are handled separately via Cloudinary uploads).
const WRITABLE_FIELDS = [
  "title",
  "author",
  "isbn",
  "category",
  "description",
  "format",
  "shelfLocation",
  "totalCopies",
  "availableCopies",
  "status",
];

const EBOOK_RESOURCE_TYPES = new Set(["raw", "image", "video"]);
const EBOOK_REQUEST_TIMEOUT_MS = 15_000;

const pickWritableFields = (body) => {
  const data = {};
  WRITABLE_FIELDS.forEach((f) => {
    if (body[f] !== undefined) data[f] = body[f];
  });
  // Numeric fields arrive as strings from multipart/form-data.
  if (data.totalCopies !== undefined) data.totalCopies = Number(data.totalCopies);
  if (data.availableCopies !== undefined) data.availableCopies = Number(data.availableCopies);
  return data;
};

export const getLatestBooks = async (req, res) => {
  try {
    const books = await Book.find({ status: "active" })
      .sort({ createdAt: -1 })
      .limit(3)
      .select("title author coverImage category");
    res.json({ success: true, data: books });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── List books  GET /api/admin/books ─────────────────────────────────────────
export const listBooks = async (req, res, next) => {
  try {
    const {
      page = 1,
      limit = 12,
      search = "",
      format,
      status,
      category,
      sortBy = "createdAt",
      sortDir = "desc",
    } = req.query;

    const filter = {};
    const librarianPhysicalCatalog = req.user?.role === "librarian";

    if (search.trim()) {
      const re = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [
        { title: re },
        { author: re },
        { isbn: re },
        { bookIdentifier: re },
        { publisher: re },
        { category: re },
      ];
    }

    if (librarianPhysicalCatalog) {
      filter.format = { $in: ["physical", "both"] };
    } else if (format && format !== "all") {
      filter.format = format;
    }
    if (status && status !== "all") filter.status = status;
    if (category && category !== "all") filter.category = category;

    const skip = (Number(page) - 1) * Number(limit);
    const sort = { [sortBy]: sortDir === "asc" ? 1 : -1 };

    const [books, total] = await Promise.all([
      Book.find(filter).sort(sort).skip(skip).limit(Number(limit)).lean(),
      Book.countDocuments(filter),
    ]);

    // ── Aggregate stats for the stat cards ────────────────────────────────
    const statsFilter = {};
    if (search.trim()) {
      const re = new RegExp(escapeRegex(search.trim()), "i");
      statsFilter.$or = [
        { title: re },
        { author: re },
        { isbn: re },
        { bookIdentifier: re },
        { publisher: re },
        { category: re },
      ];
    }
    if (librarianPhysicalCatalog) {
      statsFilter.format = { $in: ["physical", "both"] };
    } else if (format && format !== "all") {
      statsFilter.format = format;
    }
    if (status && status !== "all") statsFilter.status = status;
    if (category && category !== "all") statsFilter.category = category;

    const aggregationPipeline = [
      ...(Object.keys(statsFilter).length ? [{ $match: statsFilter }] : []),
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          physical: { $sum: { $cond: [{ $eq: ["$format", "physical"] }, 1, 0] } },
          ebook: { $sum: { $cond: [{ $eq: ["$format", "ebook"] }, 1, 0] } },
          both: { $sum: { $cond: [{ $eq: ["$format", "both"] }, 1, 0] } },
          active: { $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] } },
          archived: { $sum: { $cond: [{ $eq: ["$status", "archived"] }, 1, 0] } },
        },
      },
    ];

    const [stats] = await Book.aggregate(aggregationPipeline);

    res.json({
      success: true,
      books,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      },
      stats: stats ?? {
        total: 0, physical: 0, ebook: 0,
        both: 0, active: 0, archived: 0,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ─── Get single book  GET /api/admin/books/:id ────────────────────────────────
export const getBook = async (req, res, next) => {
  try {
    const book = await Book.findById(req.params.id);
    if (!book || (req.user?.role === "librarian" && book.format === "ebook")) {
      return next(new AppError("Book not found", 404));
    }

    res.json({ success: true, data: book });
  } catch (err) {
    next(err);
  }
};

// ─── Create book  POST /api/admin/books ───────────────────────────────────────
export const createBook = async (req, res, next) => {
  let uploaded = {};
  try {
    uploaded = await uploadIncomingFiles(req.files);
    const data = { ...pickWritableFields(req.body), ...uploaded };
    console.log("BODY:", req.body);
console.log("FILES:", req.files);
console.log("DATA:", data);

    const book = await Book.create(data);

    await clearBookCache();
    socketEmitter?.emit?.("book:created", book);
    res.status(201).json({ success: true, data: book });
  } catch (err) {
    // Roll back any Cloudinary uploads if the DB write failed (e.g. validation error).
    cleanupUploaded(uploaded);
    if (err.name === "ValidationError") {
      const errors = Object.values(err.errors).map((e) => ({
        field: e.path,
        message: e.message,
      }));
      return res.status(400).json({ success: false, message: "Validation error", errors });
    }
    next(err);
  }
};

// ─── Update book  PUT /api/admin/books/:id ────────────────────────────────────
export const updateBook = async (req, res, next) => {
  let uploaded = {};
  try {
    const book = await Book.findById(req.params.id);
    if (!book) return next(new AppError("Book not found", 404));

    uploaded = await uploadIncomingFiles(req.files);
    const data = { ...pickWritableFields(req.body), ...uploaded };

    // If a new cover/ebook was uploaded, delete the old Cloudinary resource
    // now that the new one has already succeeded.
    const oldCoverPublicId = uploaded.coverImage ? book.coverImage?.publicId : null;
    const oldEbookPublicId = uploaded.ebookFile ? book.ebookFile?.publicId : null;

    Object.assign(book, data);

    if (book.availableCopies > book.totalCopies) {
      book.availableCopies = book.totalCopies;
    }

    await book.save();

    if (oldCoverPublicId) deleteCloudinaryResource(oldCoverPublicId, "image", "upload");
    if (oldEbookPublicId) deleteCloudinaryResource(oldEbookPublicId, "raw", "authenticated");

    await clearBookCache(req.params.id);
    socketEmitter?.emit?.("book:updated", book);
    res.json({ success: true, data: book });
  } catch (err) {
    cleanupUploaded(uploaded);
    if (err.name === "ValidationError") {
      const errors = Object.values(err.errors).map((e) => ({
        field: e.path,
        message: e.message,
      }));
      return res.status(400).json({ success: false, message: "Validation error", errors });
    }
    next(err);
  }
};

// ─── Delete book  DELETE /api/admin/books/:id ─────────────────────────────────
export const deleteBook = async (req, res, next) => {
  try {
    const book = await Book.findById(req.params.id);
    if (!book) return next(new AppError("Book not found", 404));

    await book.deleteOne();

    if (book.coverImage?.publicId) deleteCloudinaryResource(book.coverImage.publicId, "image", "upload");
    if (book.ebookFile?.publicId) deleteCloudinaryResource(book.ebookFile.publicId, "raw", "authenticated");

    await clearBookCache(req.params.id);
    socketEmitter?.emit?.("book:deleted", { id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};

// ─── Public: list active books  GET /api/books ───────────────────────────────
export const listPublicBooks = async (req, res, next) => {
  try {
    const {
      page     = 1,
      limit    = 12,
      search   = "",
      format,
      category,
      sortBy   = "createdAt",
      sortDir  = "desc",
    } = req.query;

    const filter = { status: "active" };

    if (search.trim()) filter.$text = { $search: search.trim() };
    if (format   && format   !== "all") filter.format   = format;
    if (category && category !== "all") filter.category = category;

    const skip = (Number(page) - 1) * Number(limit);
    const sort = { [sortBy]: sortDir === "asc" ? 1 : -1 };

    const [books, total] = await Promise.all([
      Book.find(filter)
        .select("-ebookFile") // never leak the Cloudinary publicId to the public list
        .sort(sort)
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      Book.countDocuments(filter),
    ]);

    const pagination = {
      page:       Number(page),
      limit:      Number(limit),
      total,
      totalPages: Math.ceil(total / Number(limit)),
    };

    const response = {
      success: true,
      data:       books,
      books,
      pagination,
    };

    res.json(response);
  } catch (err) {
    next(err);
  }
};

// ─── Public: get single active book  GET /api/books/:id ──────────────────────
export const getPublicBook = async (req, res, next) => {
  try {
    const book = await Book.findOne({
      _id: req.params.id,
      status: "active",
    }).select("-ebookFile");

    if (!book) return next(new AppError("Book not found", 404));

    res.json({ success: true, data: book });
  } catch (err) {
    next(err);
  }
};

// ─── Stream / serve e-book PDF  GET /api/books/:id/read ──────────────────────
// Protected: only logged-in, university-verified students.
//
// The Cloudinary signed URL is generated and fetched SERVER-SIDE only —
// it never reaches the client. The client just gets a stream of PDF bytes
// from our own domain, same as before.
export const readEbook = async (req, res, next) => {
  try {
    // IMPORTANT: university verification must be enforced here, not only in
    // the frontend hook — otherwise a direct API call bypasses it entirely.
    if (!req.user?.isUniversityVerified && req.user?.role !== "admin") {
      return next(new AppError("University verification required", 403));
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      return next(new AppError("Book not found", 404));
    }

    const book = await Book.findOne({
      _id: req.params.id,
      status: "active",
      format: { $in: ["ebook", "both"] },
    });

    if (!book) return next(new AppError("Book not found", 404));
    if (!book.ebookFile?.publicId) return next(new AppError("No PDF available for this book", 404));

    if (typeof book.ebookFile.publicId !== "string") {
      return next(new AppError("PDF storage reference is invalid.", 500));
    }
    const publicId = book.ebookFile.publicId.trim();
    const resourceType = book.ebookFile.resourceType || "raw";
    if (
      !publicId ||
      /^https?:\/\//i.test(publicId) ||
      /[\u0000-\u001f]/u.test(publicId) ||
      !EBOOK_RESOURCE_TYPES.has(resourceType)
    ) {
      console.error("[BookRead] Invalid Cloudinary ebook reference", {
        bookId: String(book._id),
        resourceType,
      });
      return next(new AppError("PDF storage reference is invalid.", 500));
    }

    const signedUrl = getSignedEbookUrl(publicId, {
      resourceType,
      expiresInSeconds: 120,
    });

    const options = {};
    if (req.headers.range) {
      options.headers = { range: req.headers.range };
    }

    const https = await import("https");
    let failureHandled = false;
    const handleUpstreamFailure = (
      err,
      statusCode = 502,
      message = "Failed to retrieve PDF from storage.",
      upstreamStatusCode
    ) => {
      if (failureHandled) return;
      failureHandled = true;
      console.error("[BookRead] Cloudinary PDF retrieval failed", {
        bookId: String(book._id),
        resourceType,
        responseStatus: statusCode,
        upstreamStatusCode,
        errorCode: err?.code,
        errorName: err?.name,
      });
      if (res.headersSent) {
        res.destroy(err);
        return;
      }
      next(new AppError(message, statusCode));
    };

    const request = https.get(signedUrl, options, (upstream) => {
      if (upstream.statusCode === 416) {
        upstream.resume();
        res.setHeader("Accept-Ranges", upstream.headers["accept-ranges"] || "bytes");
        if (upstream.headers["content-range"]) {
          res.setHeader("Content-Range", upstream.headers["content-range"]);
        }
        res.setHeader("Content-Length", "0");
        return res.status(416).end();
      }

      if (upstream.statusCode !== 200 && upstream.statusCode !== 206) {
        upstream.resume();
        if (upstream.statusCode === 404) {
          return handleUpstreamFailure(null, 404, "PDF file is unavailable in storage.", upstream.statusCode);
        }
        if (upstream.statusCode === 429) {
          const retryAfter = upstream.headers["retry-after"];
          if (typeof retryAfter === "string" && /^\d+$/u.test(retryAfter)) {
            res.setHeader("Retry-After", retryAfter);
          }
          return handleUpstreamFailure(null, 503, "PDF storage is temporarily unavailable.", upstream.statusCode);
        }
        return handleUpstreamFailure(null, 502, undefined, upstream.statusCode);
      }

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${encodeURIComponent(book.title)}.pdf"`
      );
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.status(upstream.statusCode);
      if (upstream.headers["content-length"]) {
        res.setHeader("Content-Length", upstream.headers["content-length"]);
      }
      if (upstream.headers["content-range"]) {
        res.setHeader("Content-Range", upstream.headers["content-range"]);
      }
      res.setHeader("Accept-Ranges", upstream.headers["accept-ranges"] || "bytes");

      upstream.on("error", (err) => {
        handleUpstreamFailure(err);
      });
      upstream.pipe(res);
    });

    request.setTimeout(EBOOK_REQUEST_TIMEOUT_MS, () => {
      const timeoutError = new Error("Cloudinary PDF request timed out");
      timeoutError.code = "ETIMEDOUT";
      request.destroy(timeoutError);
    });
    request.on("error", (err) => handleUpstreamFailure(err));
    res.once("close", () => {
      if (!res.writableEnded) request.destroy();
    });
  } catch (err) {
    next(err);
  }
};

// ─── Extract raw page text for the AI panel  GET /api/books/:id/pages/:page/text
// Optional but recommended: instead of extracting PDF text in the browser
// (pdf.js in AIPanel.jsx), you can do it here server-side so the raw PDF
// bytes never touch client JS at all. See notes below the file list.