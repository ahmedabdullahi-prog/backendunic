import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ role: { findOne: vi.fn() } }));
vi.mock("../model/userrole.js", () => ({ default: mocks.role }));

import {
  getEffectivePermissions,
  invalidateRoleCache,
} from "../middleware/Rbac.js";
import {
  isLibrarianLibraryRoute,
  restrictLibrarianToLibraryRoutes,
} from "../middleware/librarianAccess.js";

describe("librarian route allowlist", () => {
  it("allows explicit library management operations and rejects unrelated admin APIs", () => {
    expect(isLibrarianLibraryRoute("POST", "/borrows")).toBe(true);
    expect(isLibrarianLibraryRoute("POST", "/library/students/verify-qr")).toBe(true);
    expect(isLibrarianLibraryRoute("POST", "/borrows/507f1f77bcf86cd799439011/return")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/borrows/students/search")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/borrows/507f1f77bcf86cd799439011")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/books")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/books/507f1f77bcf86cd799439012")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/books/507f1f77bcf86cd799439012/borrowing-history")).toBe(true);
    expect(isLibrarianLibraryRoute("POST", "/books")).toBe(true);
    expect(isLibrarianLibraryRoute("PUT", "/books/507f1f77bcf86cd799439012")).toBe(true);
    expect(isLibrarianLibraryRoute("DELETE", "/books/507f1f77bcf86cd799439012")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/seats")).toBe(true);
    expect(isLibrarianLibraryRoute("POST", "/seats")).toBe(true);
    expect(isLibrarianLibraryRoute("PUT", "/seats/507f1f77bcf86cd799439012")).toBe(true);
    expect(isLibrarianLibraryRoute("PATCH", "/seats/507f1f77bcf86cd799439012/status")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/library/students/search")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/seats/507f1f77bcf86cd799439012/timeline")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/seat-reservations/stats")).toBe(true);
    expect(isLibrarianLibraryRoute("GET", "/reservations/lookup/qr/token")).toBe(true);
    expect(isLibrarianLibraryRoute("POST", "/reservations/checkin/507f1f77bcf86cd799439013")).toBe(true);
    expect(isLibrarianLibraryRoute("POST", "/reservations/checkout/507f1f77bcf86cd799439013")).toBe(true);
    expect(isLibrarianLibraryRoute("POST", "/users")).toBe(false);
    expect(isLibrarianLibraryRoute("GET", "/analytics")).toBe(false);
    expect(isLibrarianLibraryRoute("POST", "/library/students/verify-qr/extra")).toBe(false);
    expect(isLibrarianLibraryRoute("POST", "/books/extra")).toBe(false);
    expect(isLibrarianLibraryRoute("PUT", "/books/book-1")).toBe(false);
    expect(isLibrarianLibraryRoute("DELETE", "/books/book-1")).toBe(false);
    expect(isLibrarianLibraryRoute("GET", "/book-reservations")).toBe(false);
    expect(isLibrarianLibraryRoute("PATCH", "/book-reservations/reservation-1")).toBe(false);
    expect(isLibrarianLibraryRoute("DELETE", "/seats/507f1f77bcf86cd799439012")).toBe(false);
    expect(isLibrarianLibraryRoute("POST", "/seats/bulk")).toBe(false);
    expect(isLibrarianLibraryRoute("PATCH", "/seat-reservations/reservation-1/cancel")).toBe(false);
    expect(isLibrarianLibraryRoute("POST", "/seat-reservations/bulk")).toBe(false);
    expect(isLibrarianLibraryRoute("PATCH", "/borrows/borrow-1/extend")).toBe(false);
    expect(isLibrarianLibraryRoute("PATCH", "/borrows/borrow-1/lost")).toBe(false);
    expect(isLibrarianLibraryRoute("GET", "/borrows/stats")).toBe(false);
  });

  it("blocks librarians outside the library allowlist without restricting admins", () => {
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();

    restrictLibrarianToLibraryRoutes(
      { user: { role: "librarian" }, method: "GET", path: "/users" },
      res,
      next
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();

    restrictLibrarianToLibraryRoutes(
      { user: { role: "admin" }, method: "GET", path: "/users" },
      res,
      next
    );
    expect(next).toHaveBeenCalledOnce();
  });

  it("returns 403 for librarian admin-only and unsafe bulk actions", () => {
    const forbiddenRequests = [
      ["POST", "/books/extra"],
      ["PUT", "/books/book-1"],
      ["DELETE", "/books/book-1"],
      ["GET", "/book-reservations"],
      ["PATCH", "/book-reservations/reservation-1"],
      ["DELETE", "/seats/507f1f77bcf86cd799439012"],
      ["POST", "/seats/bulk"],
      ["PATCH", "/seat-reservations/reservation-1/cancel"],
      ["POST", "/seat-reservations/bulk"],
      ["PATCH", "/borrows/borrow-1/extend"],
      ["PATCH", "/borrows/borrow-1/lost"],
    ];

    for (const [method, path] of forbiddenRequests) {
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
      const next = vi.fn();
      restrictLibrarianToLibraryRoutes(
        { user: { role: "librarian" }, method, path },
        res,
        next
      );
      expect(res.status, `${method} ${path}`).toHaveBeenCalledWith(403);
      expect(next, `${method} ${path}`).not.toHaveBeenCalled();
    }
  });

  it("allows librarians through only for an allowlisted method and path", () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();

    restrictLibrarianToLibraryRoutes(
      { user: { role: "librarian" }, method: "POST", path: "/library/students/verify-qr" },
      res,
      next
    );
    expect(next).toHaveBeenCalledOnce();

    next.mockClear();
    restrictLibrarianToLibraryRoutes(
      { user: { role: "librarian" }, method: "DELETE", path: "/library/students/verify-qr" },
      res,
      next
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("clamps persisted role permissions and user overrides to library capabilities", async () => {
    invalidateRoleCache("librarian");
    mocks.role.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        permissions: ["book.view", "book.create", "book.edit", "book.delete", "seat.manage", "student.view.library", "reservation.view", "exam.create", "lab.access", "analytics.view"],
      }),
    });

    const permissions = await getEffectivePermissions({
      role: "librarian",
      permissionOverrides: { "lab.access": true, "book.borrow": true },
    });

    expect(permissions).toContain("book.view");
    expect(permissions).toContain("book.create");
    expect(permissions).toContain("book.edit");
    expect(permissions).toContain("book.delete");
    expect(permissions).toContain("book.borrow");
    expect(permissions).toContain("seat.manage");
    expect(permissions).toContain("student.view.library");
    expect(permissions).toContain("reservation.view");
    expect(permissions).not.toContain("reservation.cancel");
    expect(permissions).not.toContain("exam.create");
    expect(permissions).not.toContain("lab.access");
    expect(permissions).not.toContain("analytics.view");
  });
});
