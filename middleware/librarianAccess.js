const LIBRARIAN_LIBRARY_ROUTES = [
  ["GET", /^\/borrows$/],
  ["GET", /^\/borrows\/students\/search$/],
  ["GET", /^\/borrows\/[a-f\d]{24}$/i],
  ["POST", /^\/borrows$/],
  ["POST", /^\/borrows\/[a-f\d]{24}\/return$/i],
  ["GET", /^\/books$/],
  ["GET", /^\/books\/[a-f\d]{24}$/i],
  ["GET", /^\/books\/[a-f\d]{24}\/borrowing-history$/i],
  ["POST", /^\/books$/],
  ["PUT", /^\/books\/[a-f\d]{24}$/i],
  ["DELETE", /^\/books\/[a-f\d]{24}$/i],
  ["GET", /^\/seats$/],
  ["GET", /^\/seats\/[a-f\d]{24}$/i],
  ["GET", /^\/seats\/[a-f\d]{24}\/timeline$/i],
  ["POST", /^\/seats$/],
  ["PUT", /^\/seats\/[a-f\d]{24}$/i],
  ["PATCH", /^\/seats\/[a-f\d]{24}\/status$/i],
  ["GET", /^\/library\/students\/search$/],
  ["GET", /^\/seat-reservations$/],
  ["GET", /^\/seat-reservations\/stats$/],
  ["GET", /^\/seat-reservations\/[a-f\d]{24}$/i],
  ["GET", /^\/reservations$/],
  ["GET", /^\/reservations\/qr-stats$/],
  ["GET", /^\/reservations\/lookup\/qr\/[^/]+$/],
  ["GET", /^\/reservations\/lookup\/id\/[a-f\d]{24}$/i],
  ["GET", /^\/reservations\/[a-f\d]{24}$/i],
  ["POST", /^\/reservations\/(?:checkin|checkout)\/[a-f\d]{24}$/i],
  ["POST", /^\/library\/students\/verify-qr$/],
];

export const isLibrarianLibraryRoute = (method, path) =>
  LIBRARIAN_LIBRARY_ROUTES.some(
    ([allowedMethod, pattern]) => allowedMethod === method && pattern.test(path)
  );

export const restrictLibrarianToLibraryRoutes = (req, res, next) => {
  if (
    req.user?.role !== "librarian" ||
    isLibrarianLibraryRoute(req.method, req.path)
  ) {
    return next();
  }

  return res.status(403).json({
    message: "Librarians may only access library operations.",
    code: "error_forbidden",
  });
};
