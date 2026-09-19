import Book from "../model/Book.js";
import { AppError } from "../utils/AppError.js";
import { parsePaginationQuery, buildPaginationMeta } from "../utils/pagination.js";
import { buildSearchQuery, pickAllowedFilters } from "../utils/queryBuilder.js";
import { formatBook } from "../utils/formatters.js";

export const listBooks = async (query) => {
  const { page, limit, skip } = parsePaginationQuery(query);
  const searchFilter = buildSearchQuery(query.search, [
    "title",
    "author",
    "isbn",
    "category",
  ]);
  const extra = pickAllowedFilters(query, {
    category: "category",
    type: "type",
  });
  const filter = { ...searchFilter, ...extra };

  const [books, total] = await Promise.all([
    Book.find(filter).sort({ title: 1 }).skip(skip).limit(limit),
    Book.countDocuments(filter),
  ]);

  return {
    data: books.map(formatBook),
    pagination: buildPaginationMeta(total, page, limit),
  };
};

export const getBookById = async (id) => {
  const book = await Book.findById(id);
  if (!book) throw new AppError("Book not found", 404);
  return formatBook(book);
};

export const createBook = async (body) => {
  const book = await Book.create({
    title: body.title,
    author: body.author,
    category: body.category,
    isbn: body.isbn,
    quantity: body.quantity ?? 1,
    availableCopies: body.availableCopies ?? body.quantity ?? 1,
    location: body.location,
    coverImage: body.coverImage,
    description: body.description,
    type: body.type || "physical",
  });
  return formatBook(book);
};

export const updateBook = async (id, body) => {
  const book = await Book.findById(id);
  if (!book) throw new AppError("Book not found", 404);

  const fields = [
    "title",
    "author",
    "category",
    "isbn",
    "quantity",
    "availableCopies",
    "location",
    "coverImage",
    "description",
    "type",
  ];
  fields.forEach((f) => {
    if (body[f] !== undefined) book[f] = body[f];
  });
  if (book.availableCopies > book.quantity) {
    book.availableCopies = book.quantity;
  }
  await book.save();
  return formatBook(book);
};

export const deleteBook = async (id) => {
  const book = await Book.findById(id);
  if (!book) throw new AppError("Book not found", 404);
  await book.deleteOne();
  return true;
};
