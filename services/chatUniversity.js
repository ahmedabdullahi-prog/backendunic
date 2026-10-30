import User from "../model/User.js";
import Registry from "../model/Registry.js";
import Teacher from "../model/Teacher.js";
import UniversityStudent from "../model/UniversityStudent.js";

const UNIVERSITY_OF_SOMALIA_ID = "UNISO";
const AFFILIATION_FIELDS = "_id universityId registryId registryModel isUniversityVerified universityVerified";
const REGISTRY_FIELDS = "_id universityId institutionId role status isClaimed claimedBy";
const ACTIVE_REGISTRY_STATUSES = new Set(["active", "graduated", ""]);
const idString = (value) => String(value?._id ?? value ?? "");
const isVerified = (user) =>
  user.isUniversityVerified === true || user.universityVerified === true;

const getAcademicRecords = async (userIds, registryRefs) => {
  const linkedRecords = [
    { userId: { $in: userIds } },
    ...(registryRefs.length ? [{ _id: { $in: registryRefs } }] : []),
  ];
  const [students, teachers] = await Promise.all([
    UniversityStudent.find({ $or: linkedRecords })
      .select("_id userId registryId")
      .lean(),
    Teacher.find({ $or: linkedRecords })
      .select("_id userId registryId")
      .lean(),
  ]);
  return [...students, ...teachers];
};

export const resolveCanonicalUniversityIds = async (inputUserIds) => {
  const userIds = [...new Set(inputUserIds.map(idString).filter(Boolean))];
  if (!userIds.length) return new Map();

  const users = await User.find({ _id: { $in: userIds } })
    .select(AFFILIATION_FIELDS)
    .lean();
  const usersById = new Map(users.map((user) => [idString(user._id), user]));
  const registryRefs = [...new Set(users
    .map((user) => idString(user.registryId))
    .filter(Boolean))];
  const verifiedUniversityIds = [...new Set(users
    .filter(isVerified)
    .map((user) => String(user.universityId ?? "").trim().toUpperCase())
    .filter(Boolean))];

  const academicRecords = await getAcademicRecords(userIds, registryRefs);
  const linkedRegistryIds = [...new Set(academicRecords
    .map((record) => idString(record.registryId))
    .filter(Boolean))];
  const registryClauses = [
    { claimedBy: { $in: userIds } },
    ...(registryRefs.length ? [{ _id: { $in: registryRefs } }] : []),
    ...(linkedRegistryIds.length ? [{ _id: { $in: linkedRegistryIds } }] : []),
    ...(verifiedUniversityIds.length ? [{ universityId: { $in: verifiedUniversityIds } }] : []),
  ];
  const registries = await Registry.find({ $or: registryClauses })
    .select(REGISTRY_FIELDS)
    .lean();

  const affiliationsByUser = new Map(userIds.map((userId) => [userId, new Set()]));
  for (const registry of registries) {
    if (!ACTIVE_REGISTRY_STATUSES.has(String(registry.status ?? "active").toLowerCase())) continue;

    const registryOwnerId = idString(registry.claimedBy);
    // Historical Registry rows all belong to Uni Somalia; their universityId is a
    // per-person student/teacher number, not a shared institution identifier.
    const institutionId = String(
      registry.institutionId || UNIVERSITY_OF_SOMALIA_ID
    ).trim().toUpperCase();
    if (!institutionId) continue;

    for (const userId of userIds) {
      const user = usersById.get(userId);
      if (!user) continue;

      const registryIsClaimedByAnotherUser = registryOwnerId && registryOwnerId !== userId;
      if (registryIsClaimedByAnotherUser) continue;

      const hasDirectRegistryLink = idString(user.registryId) === idString(registry._id);
      const hasAcademicRecordLink = academicRecords.some((record) =>
        idString(record.registryId) === idString(registry._id)
        && (
          idString(record.userId) === userId
          || idString(user.registryId) === idString(record._id)
        )
      );
      const hasClaimedRegistryLink = registryOwnerId === userId;
      const hasVerifiedLegacyIdLink = isVerified(user)
        && Boolean(user.universityId)
        && Boolean(registry.universityId)
        && String(user.universityId ?? "").trim().toUpperCase()
          === String(registry.universityId ?? "").trim().toUpperCase()
        && Boolean(registry.isClaimed);
      const hasVerifiedRegistryOwnership =
        registryOwnerId === userId || registry.isClaimed === true;

      if (
        hasVerifiedRegistryOwnership
        && (
          hasDirectRegistryLink
          || hasAcademicRecordLink
          || hasClaimedRegistryLink
          || hasVerifiedLegacyIdLink
        )
      ) {
        affiliationsByUser.get(userId).add(institutionId);
      }
    }
  }

  return new Map([...affiliationsByUser].map(([userId, institutions]) => [
    userId,
    institutions.size === 1 ? [...institutions][0] : null,
  ]));
};

export const hasSameUniversityUsers = async (inputUserIds) => {
  const userIds = [...new Set(inputUserIds.map(idString).filter(Boolean))];
  if (!userIds.length) return false;

  const affiliations = await resolveCanonicalUniversityIds(userIds);
  const institutionIds = userIds.map((userId) => affiliations.get(userId));
  return institutionIds.every(Boolean) && new Set(institutionIds).size === 1;
};
