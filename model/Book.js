import mongoose from "mongoose";

const bookSchema = new mongoose.Schema(
  {
    title: {
      type:     String,
      required: [true, "Title is required"],
      trim:     true,
    },

    author: {
      type:     String,
      required: [true, "Author is required"],
      trim:     true,
    },

    isbn: {
      type:   String,
      trim:   true,
      unique: true,
      sparse: true,
    },

    category: {
      type:  String,
      trim:  true,
    },

    publisher: { type: String, trim: true },
    publicationYear: { type: Number, min: 0 },
    bookIdentifier: { type: String, trim: true, uppercase: true, unique: true, sparse: true },

    description: {
      type:  String,
      trim:  true,
    },

    // ── Cover image — public Cloudinary resource (fine to expose directly) ──
    coverImage: {
      url:      { type: String },       // secure_url, safe to use in <img src>
      publicId: { type: String },       // needed to delete/replace later
    },

    format: {
      type:     String,
      enum:     ["physical", "ebook", "both"],
      required: [true, "Format is required"],
      default:  "physical",
    },

    // ── Physical fields ────────────────────────────────────────────────────
    shelfLocation: {
      type: String,
      trim: true,
    },

    totalCopies: {
      type:    Number,
      default: 0,
      min:     [0, "Total copies cannot be negative"],
    },

    availableCopies: {
      type:    Number,
      default: 0,
      min:     [0, "Available copies cannot be negative"],
    },

    // ── E-book field — PRIVATE Cloudinary resource ──────────────────────────
    // No public URL is ever stored. Only the publicId, which is meaningless
    // without a server-generated signed URL (see utils/cloudinaryFiles.js).
    ebookFile: {
      publicId:     { type: String },
      resourceType: { type: String, default: "raw" },
    },

    // ── Status ────────────────────────────────────────────────────────────
    status: {
      type:    String,
      enum:    ["active", "archived"],
      default: "active",
    },

    borrowCount: {
      type:    Number,
      default: 0,
    },
  },
  {
    timestamps: true,
    toJSON:     { virtuals: true },
    toObject:   { virtuals: true },
  }
);

// ── Indexes ──────────────────────────────────────────────────────────────────
bookSchema.index({ title: "text", author: "text", isbn: "text" });
bookSchema.index({ status: 1 });
bookSchema.index({ format: 1 });
bookSchema.index({ category: 1 });

// ── Virtual: is the physical stock fully borrowed? ────────────────────────────
bookSchema.virtual("outOfStock").get(function () {
  if (!["physical", "both"].includes(this.format)) return false;
  return this.availableCopies === 0;
});

// ── Virtual: does this book have a PDF attached? (handy for the frontend) ────
bookSchema.virtual("hasEbook").get(function () {
  return Boolean(this.ebookFile?.publicId);
});

// ── Pre-save guard: availableCopies must not exceed totalCopies ───────────────
bookSchema.pre("save", function () {
  if (
    ["physical", "both"].includes(this.format) &&
    this.availableCopies > this.totalCopies
  ) {
    throw new Error("Available copies cannot exceed total copies");
  }
});

const Book = mongoose.model("Book", bookSchema);
export default Book;