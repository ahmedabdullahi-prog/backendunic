import mongoose from "mongoose";
import { connectDB } from "./config/db.js";
import Book from "./model/Book.js";

const SAMPLE_BOOKS = [
  {
    title: "Introduction to Algorithms",
    author: "Cormen, Leiserson, Rivest, Stein",
    category: "Computer Science",
    isbn: "978-0262046305",
    quantity: 12,
    availableCopies: 8,
    location: "Shelf A-1",
    type: "physical",
    description: "Comprehensive algorithms textbook.",
  },
  {
    title: "Database System Concepts",
    author: "Silberschatz, Korth, Sudarshan",
    category: "Computer Science",
    isbn: "978-0078022159",
    quantity: 8,
    availableCopies: 5,
    location: "Shelf A-2",
    type: "physical",
  },
  {
    title: "Medical Physiology",
    author: "Guyton and Hall",
    category: "Medicine",
    isbn: "978-1455770052",
    quantity: 6,
    availableCopies: 2,
    location: "Shelf M-3",
    type: "physical",
  },
  {
    title: "UNISO Digital Library Thesis Archive 2025",
    author: "Various",
    category: "Thesis",
    quantity: 1,
    availableCopies: 1,
    location: "Digital",
    type: "thesis",
  },
];

const seed = async () => {
  await connectDB();
  for (const book of SAMPLE_BOOKS) {
    await Book.findOneAndUpdate(
      { title: book.title, author: book.author },
      book,
      { upsert: true, returnDocument: 'after' }
    );
  }
  console.log(`Seeded ${SAMPLE_BOOKS.length} books`);
  await mongoose.disconnect();
};

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
