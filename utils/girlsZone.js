import Registry from "../model/Registry.js";

/**
 * Returns an error payload if the user may not book this seat, or null if allowed.
 */
export const getGirlsZoneBookingError = async (user, seat) => {
  if (!seat || seat.zone !== "girls_only") return null;
  if (user.role === "admin") return null;

  // must be university verified
  if (!user.isUniversityVerified || !user.universityId) {
    return {
      status: 403,
      message: "Verify your university ID before reserving girls-only seats.",
      code: "GIRLS_ZONE_REQUIRES_VERIFICATION",
    };
  }

  // 🔥 NEW: use Registry instead of UniversityStudent
  const record = await Registry.findOne({
    universityId: user.universityId,
  }).select("gender");

  const gender = record?.gender?.toLowerCase();

  // allow only female
  if (gender !== "female") {
    return {
      status: 403,
      message: "This zone is reserved for female students only.",
      code: "GIRLS_ZONE_FORBIDDEN",
    };
  }

  return null;
};