import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import "../config/config.js";
import Book from "../model/Book.js";
import Favorite from "../model/Favorite.js";
import ReadingProgress from "../model/ReadingProgress.js";
import Bookmark from "../model/Bookmark.js";
import Note from "../model/Note.js";
import BookView from "../model/BookView.js";
import { deleteCloudinaryResource } from "../utils/cloudinaryFiles.js";

export async function runBookCleanup(options = { dryRun: true }) {
  await mongoose.connect(process.env.DATABASEURL);
  console.log(`[Book Cleanup] Connected to database. Dry Run: ${options.dryRun}`);

  const books = await Book.find().lean();
  console.log(`[Book Cleanup] Found ${books.length} books to remove.`);

  const report = {
    dryRun: options.dryRun,
    booksCount: books.length,
    deletedBooks: [],
    deletedReadingProgress: 0,
    deletedBookmarks: 0,
    deletedNotes: 0,
    deletedFavorites: 0,
    deletedBookViews: 0,
    cloudinaryDeleted: [],
  };

  for (const book of books) {
    const bookId = book._id;
    console.log(`[Book Cleanup] Processing book: "${book.title}" (ID: ${bookId})`);

    const progressCount = await ReadingProgress.countDocuments({ bookId });
    const bookmarkCount = await Bookmark.countDocuments({ bookId });
    const noteCount = await Note.countDocuments({ bookId });
    const favCount = await Favorite.countDocuments({ bookId });
    const viewCount = await BookView.countDocuments({ $or: [{ book: bookId }, { bookId }] });

    report.deletedReadingProgress += progressCount;
    report.deletedBookmarks += bookmarkCount;
    report.deletedNotes += noteCount;
    report.deletedFavorites += favCount;
    report.deletedBookViews += viewCount;

    report.deletedBooks.push({
      id: bookId,
      title: book.title,
      coverImage: book.coverImage?.publicId,
      ebookFile: book.ebookFile?.publicId,
    });

    if (!options.dryRun) {
      // Remove dependent records
      await ReadingProgress.deleteMany({ bookId });
      await Bookmark.deleteMany({ bookId });
      await Note.deleteMany({ bookId });
      await Favorite.deleteMany({ bookId });
      await BookView.deleteMany({ $or: [{ book: bookId }, { bookId }] });

      // Clean up Cloudinary assets
      if (book.coverImage?.publicId) {
        try {
          await deleteCloudinaryResource(book.coverImage.publicId, "image", "upload");
          report.cloudinaryDeleted.push(book.coverImage.publicId);
        } catch (err) {
          console.warn(`[Book Cleanup] Could not delete cover ${book.coverImage.publicId}:`, err.message);
        }
      }

      if (book.ebookFile?.publicId) {
        try {
          const resType = book.ebookFile.resourceType || "raw";
          await deleteCloudinaryResource(book.ebookFile.publicId, resType, "authenticated");
          report.cloudinaryDeleted.push(book.ebookFile.publicId);
        } catch (err) {
          console.warn(`[Book Cleanup] Could not delete ebook ${book.ebookFile.publicId}:`, err.message);
        }
      }

      // Delete the book record
      await Book.deleteOne({ _id: bookId });
      console.log(`[Book Cleanup] Successfully deleted book record: ${book.title}`);
    }
  }

  console.log("[Book Cleanup] Summary Report:", JSON.stringify(report, null, 2));
  await mongoose.disconnect();
  return report;
}

if (process.argv[1]?.endsWith("cleanupOldBooks.js")) {
  const isDryRun = !process.argv.includes("--execute");
  runBookCleanup({ dryRun: isDryRun })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[Book Cleanup] Error:", err);
      process.exit(1);
    });
}
