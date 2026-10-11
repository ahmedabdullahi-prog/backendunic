import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findOne: vi.fn(),
}));

vi.mock("../model/userrole.js", () => ({
  default: { findOne: mocks.findOne },
}));

const { invalidateRoleCache, requirePermission } = await import("../middleware/Rbac.js");

const createResponse = () => ({
  status: vi.fn().mockReturnThis(),
  json: vi.fn().mockReturnThis(),
});

const permissionsByRole = {
  student: ["book.view"],
  librarian: ["book.view", "book.create", "book.edit", "book.manage"],
  admin: ["book.view", "book.create", "book.edit", "book.delete", "book.manage"],
  "no-book-access": [],
};

describe("book reading permission", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(permissionsByRole).forEach(invalidateRoleCache);
    mocks.findOne.mockImplementation(({ name }) => ({
      lean: vi.fn().mockResolvedValue({ permissions: permissionsByRole[name] ?? [] }),
    }));
  });

  it.each(["student", "librarian", "admin"])(
    "permits %s with the existing book.view permission",
    async (role) => {
      const req = { user: { role } };
      const res = createResponse();
      const next = vi.fn();

      await requirePermission("book.view")(req, res, next);

      expect(next).toHaveBeenCalledOnce();
      expect(req.userPermissions).toContain("book.view");
      expect(res.status).not.toHaveBeenCalled();
    }
  );

  it("returns 401 when no authenticated user is present", async () => {
    const res = createResponse();
    const next = vi.fn();

    await requirePermission("book.view")({}, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 403 when the authenticated role lacks book.view", async () => {
    const res = createResponse();
    const next = vi.fn();

    await requirePermission("book.view")({ user: { role: "no-book-access" } }, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("does not grant book-management permissions to students", async () => {
    const req = { user: { role: "student" } };
    const res = createResponse();
    const next = vi.fn();

    await requirePermission("book.create")(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});
