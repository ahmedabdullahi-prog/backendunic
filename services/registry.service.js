import bcrypt from "bcryptjs";
import crypto from "crypto";
import { registryRepository } from "../repositories/registry.js";
import { userRepository } from "../repositories/user.js";
import AppError from "../utils/AppError.js";
import Teacher from "../model/Teacher.js";
import Librarian from "../model/Librarian.js";

const normalizeRegistryId = (value) =>
  String(value || "").trim().toUpperCase().replace(/^L\s*(\d+)$/, "L $1");

const registryIdVariants = (value) => {
  const normalizedId = normalizeRegistryId(value);
  const compactId = normalizedId.replace(/^L (\d+)$/, "L$1");
  return [...new Set([normalizedId, compactId])];
};

export const registryService = {
  async checkLibrarianId(librarianId) {
    const formattedId = normalizeRegistryId(librarianId);
    const librarian = await Librarian.findOne({
      librarianId: { $in: registryIdVariants(formattedId) },
    }).lean();

    if (!librarian) {
      throw new AppError(
        "No record was found for this University ID.",
        404,
        "error_id_not_found"
      );
    }
    if (librarian.status !== "active") {
      throw new AppError(
        "This librarian account is inactive or unavailable. Please contact an administrator.",
        403,
        "error_librarian_inactive"
      );
    }

    return {
      universityId: librarian.librarianId,
      librarianId: librarian.librarianId,
      accountType: "librarian",
      role: "librarian",
      requiresLogin: true,
      isAvailable: false,
    };
  },

  async _getLibrarianIdResult(librarianId) {
    const librarian = await Librarian.findOne({
      librarianId: { $in: registryIdVariants(librarianId) },
    }).lean();
    if (!librarian || librarian.status !== "active") {
      throw new AppError(
        "This librarian account is inactive or unavailable. Please contact an administrator.",
        403,
        "error_librarian_inactive"
      );
    }

    return {
      universityId: librarian.librarianId,
      librarianId: librarian.librarianId,
      accountType: "librarian",
      role: "librarian",
      requiresLogin: true,
      isAvailable: false,
    };
  },

  /**
   * Step 1: Check if a university ID exists in the (real) registry and
   * is unclaimed. No dev-mode auto-create, no test password hints —
   * an ID that isn't in the database is simply not found.
   */
  async checkUniversityId(universityId) {
    const formattedId = normalizeRegistryId(universityId);
    const registryEntries = await Promise.all(
      registryIdVariants(formattedId).map((id) => registryRepository.findByUniversityId(id))
    );
    const registryEntry = registryEntries.find(Boolean);

    if (!registryEntry) {
      const librarian = await Librarian.findOne({
        librarianId: { $in: registryIdVariants(formattedId) },
      }).lean();
      if (librarian) return this._getLibrarianIdResult(formattedId);
      throw new AppError(
        "No record was found for this University ID.",
        404,
        "error_id_not_found"
      );
    }

    if (registryEntry.role === "librarian") {
      return this._getLibrarianIdResult(formattedId);
    }

    if (registryEntry.isClaimed) {
      throw new AppError(
        "This University ID has already been claimed by another account",
        400,
        "error_id_already_claimed"
      );
    }
    if (registryEntry.status !== "active") {
      throw new AppError(
        "This University ID is not active and cannot be linked.",
        403,
        "error_id_inactive"
      );
    }

    return {
      universityId: registryEntry.universityId,
      accountType: registryEntry.role,
      role: registryEntry.role,
      department: registryEntry.department,
      isAvailable: true,
    };
  },

  /**
   * Step 2: Confirm identity and link the account.
   *
   * The registry row must already exist (pre-seeded) — there is no
   * auto-create path. Verifies full name + registry password against
   * the real hash, then links eligible student or teacher rows.
   */
  async confirmUniversityId(userId, { universityId, fullName, registryPassword, password }) {
    const formattedId = normalizeRegistryId(universityId);

    // Explicitly opt in to the `password` field — it's `select: false`
    // on the schema, so a plain findOne would leave it undefined and
    // crash bcrypt.compare with "Illegal arguments: string, undefined".
    const registryEntries = await Promise.all(
      registryIdVariants(formattedId).map((id) =>
        registryRepository.findByUniversityId(id, { includePassword: true })
      )
    );
    const registryEntry = registryEntries.find(Boolean);

    const passwordToCheck = registryPassword || password;
    if (!passwordToCheck) {
      throw new AppError("Registry password is required", 400, "error_password_required");
    }
    if (!fullName?.trim()) {
      throw new AppError("Full name is required", 400, "error_name_required");
    }

    if (!registryEntry) {
      throw new AppError(
        "No record was found for this University ID.",
        404,
        "error_id_not_found"
      );
    }

    if (registryEntry.role === "librarian") {
      throw new AppError(
        "Librarian IDs cannot be claimed through student or teacher registration.",
        403,
        "error_librarian_registry_id"
      );
    }

    if (registryEntry.isClaimed) {
      throw new AppError("This University ID has already been claimed", 400, "error_id_already_claimed");
    }
    if (registryEntry.status !== "active") {
      throw new AppError(
        "This University ID is not active and cannot be linked.",
        403,
        "error_id_inactive"
      );
    }

    const inputName = fullName.trim().toLowerCase();
    const registryName = registryEntry.fullName.trim().toLowerCase();
    if (inputName !== registryName) {
      throw new AppError("Full name does not match the official registry record", 400, "error_name_mismatch");
    }

    // Belt-and-suspenders: schema marks password required, but guard
    // anyway so a data issue throws a clean 400 instead of a 500.
    if (!registryEntry.password) {
      throw new AppError(
        "This registry record has no verification password set. Contact support.",
        400,
        "error_password_missing"
      );
    }

    const isPasswordMatch = await bcrypt.compare(passwordToCheck, registryEntry.password);
    if (!isPasswordMatch) {
      throw new AppError("Incorrect registry verification password", 400, "error_password_incorrect");
    }

    const user = await userRepository.findById(userId);
    if (!user) {
      throw new AppError("User not found", 404);
    }

    registryEntry.isClaimed = true;
    registryEntry.claimedBy = user._id;
    registryEntry.claimedAt = new Date();
    await registryEntry.save();

    user.isUniversityVerified = true;
    user.universityId = formattedId;
    user.registryId = registryEntry._id;
    user.registryModel = registryEntry.role === "teacher" ? "Teacher" : "UniversityStudent";
    user.role = registryEntry.role; // Automatically upgrades guest/student -> student/teacher

    await userRepository.save(user);

    if (registryEntry.role === "teacher") {
      const teacherData = {
        registryId: registryEntry._id,
        userId: user._id,
        universityId: formattedId,
        claimedBy: user._id,
        isClaimed: true,
        email: user.email,
        fullName: registryEntry.fullName,
        status: registryEntry.status || "active",
        role: "teacher",
      };

      const existingTeacher = await Teacher.findOne({ registryId: registryEntry._id });
      if (existingTeacher) {
        await Teacher.findByIdAndUpdate(existingTeacher._id, teacherData, { returnDocument: "after", runValidators: true });
      } else {
        await Teacher.create({
          ...teacherData,
          password: crypto.randomBytes(32).toString("hex"),
        });
      }
    }

    return {
      accountType: registryEntry.role,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        isUniversityVerified: user.isUniversityVerified,
        universityId: user.universityId,
      },
      registry: {
        role: registryEntry.role,
        department: registryEntry.department,
        semester: registryEntry.semester,
      },
    };
  },
};

export default registryService;