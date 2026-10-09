import bcrypt from "bcryptjs";
import crypto from "crypto";
import { registryRepository } from "../repositories/registry.js";
import { userRepository } from "../repositories/user.js";
import AppError from "../utils/AppError.js";
import Teacher from "../model/Teacher.js";
import redisClient from "../config/redis.js";

const REGISTRY_CHECK_TTL = 30; // seconds — short, since claim status can change anytime
const registryCheckKey = (id) => `registry:check:${id}`;

export const registryService = {
  /**
   * Step 1: Check if a university ID exists in the (real) registry and
   * is unclaimed. No dev-mode auto-create, no test password hints —
   * an ID that isn't in the database is simply not found.
   *
   * Cached for REGISTRY_CHECK_TTL seconds since this endpoint gets hit
   * on every keystroke/blur of the verification form. Cache is
   * invalidated the moment the ID is actually claimed (see
   * confirmUniversityId below), so "isAvailable" never goes stale for
   * longer than the TTL in the worst case.
   */
  async checkUniversityId(universityId) {
    const formattedId = universityId.trim().toUpperCase();
    const cacheKey = registryCheckKey(formattedId);

    const cached = await redisClient.get(cacheKey);
    if (cached) {
      return JSON.parse(cached);
    }

    const registryEntry = await registryRepository.findByUniversityId(formattedId);

    if (!registryEntry) {
      // Don't cache "not found" — if it gets seeded a minute later we
      // don't want a stale miss lingering for the TTL window.
      throw new AppError(
        "No record was found for this University ID.",
        404,
        "error_id_not_found"
      );
    }

    if (registryEntry.isClaimed) {
      // Don't cache the thrown error either — always re-check claimed
      // IDs live, since this is a hard-stop case worth verifying fresh.
      throw new AppError(
        "This University ID has already been claimed by another account",
        400,
        "error_id_already_claimed"
      );
    }

    const result = {
      universityId: registryEntry.universityId,
      accountType: registryEntry.role,
      role: registryEntry.role,
      department: registryEntry.department,
      isAvailable: true,
    };

    await redisClient.set(cacheKey, JSON.stringify(result), { EX: REGISTRY_CHECK_TTL });
    return result;
  },

  /**
   * Step 2: Confirm identity and link the account.
   *
   * The registry row must already exist (pre-seeded) — there is no
   * auto-create path. Verifies full name + registry password against
   * the real hash, then links the row to the requesting user.
   */
  async confirmUniversityId(userId, { universityId, fullName, registryPassword, password }) {
    const formattedId = universityId.trim().toUpperCase();

    // Explicitly opt in to the `password` field — it's `select: false`
    // on the schema, so a plain findOne would leave it undefined and
    // crash bcrypt.compare with "Illegal arguments: string, undefined".
    const registryEntry = await registryRepository.findByUniversityId(formattedId, {
      includePassword: true,
    });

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

    if (registryEntry.isClaimed) {
      throw new AppError("This University ID has already been claimed", 400, "error_id_already_claimed");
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

    // Invalidate the check-cache for this ID now that it's claimed —
    // otherwise a stale "isAvailable: true" could linger for up to
    // REGISTRY_CHECK_TTL seconds and let someone else attempt to claim it.
    await redisClient.del(registryCheckKey(formattedId));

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