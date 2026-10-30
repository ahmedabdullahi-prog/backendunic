import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  registryRepository: { findByUniversityId: vi.fn() },
  userRepository: { findById: vi.fn(), save: vi.fn() },
  teacher: { findOne: vi.fn() },
  librarian: { findOne: vi.fn() },
}));

vi.mock("../repositories/registry.js", () => ({
  registryRepository: mocks.registryRepository,
}));
vi.mock("../repositories/user.js", () => ({
  userRepository: mocks.userRepository,
}));
vi.mock("../model/Teacher.js", () => ({ default: mocks.teacher }));
vi.mock("../model/Librarian.js", () => ({ default: mocks.librarian }));

const { registryService } = await import("../services/registry.service.js");

describe("University Registry claim eligibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.librarian.findOne.mockReturnValue({ lean: vi.fn().mockResolvedValue(null) });
  });

  it("does not advertise inactive Registry records as claimable", async () => {
    mocks.registryRepository.findByUniversityId.mockResolvedValue({
      universityId: "UNI-100",
      role: "student",
      status: "inactive",
      isClaimed: false,
    });

    await expect(registryService.checkUniversityId("UNI-100"))
      .rejects.toMatchObject({ statusCode: 403, code: "error_id_inactive" });
  });

  it("recognizes librarian Registry IDs and directs them to sign in", async () => {
    mocks.registryRepository.findByUniversityId.mockResolvedValue({
      universityId: "L 1",
      role: "librarian",
      status: "active",
      isClaimed: false,
    });
    mocks.librarian.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({ librarianId: "L 1", status: "active" }),
    });

    await expect(registryService.checkUniversityId("L1")).resolves.toMatchObject({
      universityId: "L 1",
      librarianId: "L 1",
      accountType: "librarian",
      requiresLogin: true,
    });
  });

  it("finds librarian records stored without the space in the ID", async () => {
    mocks.registryRepository.findByUniversityId.mockImplementation(async (id) =>
      id === "L1"
        ? { universityId: "L1", role: "librarian", status: "active" }
        : null
    );
    mocks.librarian.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({ librarianId: "L1", status: "active" }),
    });

    await expect(registryService.checkUniversityId("L 1")).resolves.toMatchObject({
      universityId: "L1",
      librarianId: "L1",
      accountType: "librarian",
      requiresLogin: true,
    });
    expect(mocks.registryRepository.findByUniversityId).toHaveBeenCalledWith("L1");
  });

  it("recognizes standalone librarian profiles and directs their IDs to sign-in", async () => {
    mocks.registryRepository.findByUniversityId.mockResolvedValue(null);
    mocks.librarian.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({ librarianId: "L 1", status: "active" }),
    });

    await expect(registryService.checkUniversityId("l1")).resolves.toMatchObject({
      librarianId: "L 1",
      accountType: "librarian",
      requiresLogin: true,
    });
    expect(mocks.librarian.findOne).toHaveBeenCalledWith({
      librarianId: { $in: ["L 1", "L1"] },
    });
  });

  it("supports public librarian ID verification without exposing another account type", async () => {
    mocks.librarian.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({ librarianId: "L 1", status: "active" }),
    });

    await expect(registryService.checkLibrarianId("l1")).resolves.toMatchObject({
      universityId: "L 1",
      librarianId: "L 1",
      accountType: "librarian",
      requiresLogin: true,
    });
    expect(mocks.librarian.findOne).toHaveBeenCalledWith({
      librarianId: { $in: ["L 1", "L1"] },
    });
  });

  it("does not return student or teacher records through the public librarian check", async () => {
    mocks.librarian.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    });

    await expect(registryService.checkLibrarianId("UNI-100"))
      .rejects.toMatchObject({ statusCode: 404, code: "error_id_not_found" });
  });

  it("does not link an inactive Registry record during confirmation", async () => {
    mocks.registryRepository.findByUniversityId.mockResolvedValue({
      universityId: "UNI-100",
      role: "student",
      status: "graduated",
      isClaimed: false,
    });

    await expect(registryService.confirmUniversityId("user-1", {
      universityId: "UNI-100",
      fullName: "Amina Hassan",
      registryPassword: "password",
    })).rejects.toMatchObject({ statusCode: 403, code: "error_id_inactive" });
    expect(mocks.userRepository.findById).not.toHaveBeenCalled();
  });

  it("does not let ordinary users claim a librarian Registry record", async () => {
    mocks.registryRepository.findByUniversityId.mockResolvedValue({
      universityId: "L 1",
      role: "librarian",
      status: "active",
      isClaimed: false,
    });

    await expect(registryService.confirmUniversityId("user-1", {
      universityId: "L 1",
      fullName: "Development Librarian 1",
      registryPassword: "password",
    })).rejects.toMatchObject({ statusCode: 403, code: "error_librarian_registry_id" });
    expect(mocks.userRepository.findById).not.toHaveBeenCalled();
  });
});
