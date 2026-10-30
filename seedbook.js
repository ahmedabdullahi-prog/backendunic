// seedbook.js
// Demo seed script: Clears DB and inserts your Cloudinary book

import "./config/config.js";
import mongoose from "mongoose";
import Book from "./model/Book.js";

const MONGO_URI = process.env.DATABASEURL;

if (!MONGO_URI) {
  throw new Error("DATABASEURL is missing in .env");
}

const seed = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected to MongoDB");

    // 1. Tirtir dhammaan boogaha hore u dhex joogay DB (Fresh Start)
    await Book.deleteMany({});
    console.log("Old books deleted from database.");

    // 2. Geli boogaaga cusub ee Cloudinary
    const book = await Book.create({
      title: "How to Talk to Anyone",
      author: "Leil Lowndes",
      isbn: "9780071418584",
      category: "Communication",
      description:
        "A practical guide about improving communication skills and building better relationships.",

      // Sawirka Jaljadka (Cover Image)
      coverImage: {
        url: "https://res.cloudinary.com/dfoazf96x/image/upload/v1784713345/711niZTWVtL._AC_UF894_1000_QL80__nrl4ec.jpg",
        publicId: "711niZTWVtL._AC_UF894_1000_QL80__nrl4ec",
      },

      format: "ebook",
      shelfLocation: "Demo-01",

      totalCopies: 1,
      availableCopies: 1,

      // Ebook Structure-ka Cloudinary
      ebookFile: {
        publicId: "main_1_vsepz4",
        resourceType: "raw", // ama "image" haddii aad Cloudinary ku soo upload-gareysay image ahaan
      },

      status: "active",
    });

    console.log("\n New Cloudinary book created successfully:");
    console.log(`Title: ${book.title}`);
    console.log(`Book ID: ${book._id.toString()}`);

    await mongoose.disconnect();
    console.log("Database disconnected");
  } catch (error) {
    console.error("Seed failed:", error.message);
    process.exit(1);
  }
};

seed();