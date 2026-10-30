import User from "../model/User.js";
import Registry from "../model/Registry.js";
import Teacher from "../model/Teacher.js";
import UniversityStudent from "../model/UniversityStudent.js";

const USER_FIELDS = "_id role registryId registryModel";
const REGISTRY_FIELDS = "_id institutionId role status isClaimed claimedBy";
const ACTIVE_REGISTRY_STATUSES = new Set(["active", "graduated", ""]);
const STAFF_ROLES = new Set(["teacher", "librarian", "authority"]);
const idString = (value) => String(value?._id ?? value ?? "");

const registryRoleForUser = (user) => {
  if (user.role === "student") return "student";
  if (STAFF_ROLES.has(user.role)) return "teacher";
  return null;
};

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
    .select(USER_FIELDS)
    .lean();
  const usersById = new Map(users.map((user) => [idString(user._id), user]));
  const registryRefs = [...new Set(users
    .map((user) => idString(user.registryId))
    .filter(Boolean))];
  const academicRecords = await getAcademicRecords(userIds, registryRefs);
  const linkedRegistryIds = [...new Set(academicRecords
    .map((record) => idString(record.registryId))
    .filter(Boolean))];
  const registryClauses = [
    { claimedBy: { $in: userIds } },
    ...(registryRefs.length ? [{ _id: { $in: registryRefs } }] : []),
    ...(linkedRegistryIds.length ? [{ _id: { $in: linkedRegistryIds } }] : []),
  ];
  const registries = await Registry.find({ $or: registryClauses })
    .select(REGISTRY_FIELDS)
    .lean();
  const registriesByUser = new Map(userIds.map((userId) => [userId, new Map()]));

  for (const registry of registries) {
    if (!ACTIVE_REGISTRY_STATUSES.has(String(registry.status ?? "active").toLowerCase())) continue;
    if (registry.isClaimed !== true) continue;

    const institutionId = String(registry.institutionId ?? "").trim().toUpperCase();
    if (!institutionId) continue;

    const registryId = idString(registry._id);
    const registryOwnerId = idString(registry.claimedBy);

    for (const userId of userIds) {
      const user = usersById.get(userId);
      const expectedRegistryRole = user && registryRoleForUser(user);
      if (!expectedRegistryRole || registry.role !== expectedRegistryRole) continue;
      if (registryOwnerId && registryOwnerId !== userId) continue;

      const isDirectRegistryLink = idString(user.registryId) === registryId;
      const isLinkedAcademicRecord = academicRecords.some((record) =>
        idString(record.registryId) === registryId
        && (
          idString(record.userId) === userId
          || idString(user.registryId) === idString(record._id)
        )
      );
      const isClaimedByUser = registryOwnerId === userId;

      if (isDirectRegistryLink || isLinkedAcademicRecord || isClaimedByUser) {
        registriesByUser.get(userId).set(registryId, institutionId);
      }
    }
  }

  return new Map([...registriesByUser].map(([userId, linkedRegistries]) => {
    if (linkedRegistries.size !== 1) return [userId, null];
    const [institutionId] = linkedRegistries.values();
    return [userId, institutionId];
  }));
};

export const hasSameUniversityUsers = async (inputUserIds) => {
  const userIds = [...new Set(inputUserIds.map(idString).filter(Boolean))];
  if (!userIds.length) return false;

  const users = await User.find({ _id: { $in: userIds } })
    .select("_id role")
    .lean();
  const usersById = new Map(users.map((user) => [idString(user._id), user]));
  if (userIds.some((userId) => !usersById.has(userId))) return false;

  const usersRequiringAffiliation = userIds.filter(
    (userId) => usersById.get(userId).role !== "admin"
  );
  if (!usersRequiringAffiliation.length) return true;

  const affiliations = await resolveCanonicalUniversityIds(usersRequiringAffiliation);
  const institutionIds = usersRequiringAffiliation.map((userId) =>
    affiliations.get(userId)
  );
  return institutionIds.every(Boolean) && new Set(institutionIds).size === 1;
};
