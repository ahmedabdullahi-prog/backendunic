import mongoose from "mongoose";
import { connectDB, validateDatabaseUrl } from "./config/db.js";
import Class from "./model/class.js";
import Course from "./model/course.js";
import Registry from "./model/Registry.js";
import UniversityStudent from "./model/UniversityStudent.js";

const STUDENT_IDS = Array.from({ length: 11 }, (_, index) => String(42000 + index));
const CLASS_CODE = "CS301-T1";
const APPLY = process.argv.includes("--apply");
const DRY_RUN = process.argv.includes("--dry-run");
const ALLOWED_OPTIONS = new Set(["--apply", "--dry-run"]);

const formatClass = (classDoc) =>
  `${classDoc.classCode} (academic year ${classDoc.academicYear}, semester ${classDoc.semester}, section ${classDoc.section})`;

const requireTransactions = async () => {
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== "isdbgrid") {
    throw new Error(
      "The MongoDB deployment does not support multi-document transactions. No assignment writes were attempted."
    );
  }
  if (hello.logicalSessionTimeoutMinutes == null) {
    throw new Error(
      "The MongoDB deployment does not support sessions required for transactions. No assignment writes were attempted."
    );
  }
};

const getOffering = async (session) => {
  const classes = await Class.find({ classCode: CLASS_CODE })
    .populate("courseId", "title courseCode status")
    .session(session)
    .lean();

  if (classes.length !== 1) {
    throw new Error(
      `Expected exactly one ${CLASS_CODE} class offering, found ${classes.length}. No changes were made.`
    );
  }

  const classDoc = classes[0];
  if (
    !classDoc.courseId ||
    classDoc.courseId.title?.toLowerCase() !== "database systems" ||
    !classDoc.courseId.courseCode
  ) {
    throw new Error(`${CLASS_CODE} does not reference a valid Database Systems course. No changes were made.`);
  }
  if (classDoc.status !== "active" || classDoc.courseId.status !== "active") {
    throw new Error(`${formatClass(classDoc)} or its course is inactive. No changes were made.`);
  }
  if (
    typeof classDoc.academicYear !== "string" ||
    !classDoc.academicYear.trim() ||
    !Number.isInteger(classDoc.semester) ||
    !Number.isInteger(classDoc.maxStudents) ||
    !classDoc.section?.trim()
  ) {
    throw new Error(`${CLASS_CODE} has incomplete academic year, semester, section, or capacity metadata. No changes were made.`);
  }

  return classDoc;
};

const getTargetRegistries = async (classDoc, session) => {
  const registries = await Registry.find({
    universityId: { $in: STUDENT_IDS },
    role: "student",
  })
    .select("_id universityId status")
    .session(session)
    .lean();

  const counts = new Map();
  for (const registry of registries) {
    counts.set(registry.universityId, (counts.get(registry.universityId) || 0) + 1);
  }
  const duplicateIds = [...counts].filter(([, count]) => count > 1).map(([id]) => id);
  if (duplicateIds.length) {
    throw new Error(`Duplicate student Registry IDs found: ${duplicateIds.join(", ")}. No changes were made.`);
  }

  const missingIds = STUDENT_IDS.filter((id) => !counts.has(id));
  if (missingIds.length) {
    throw new Error(
      `${formatClass(classDoc)} is missing student Registry records: ${missingIds.join(", ")}. No changes were made.`
    );
  }

  const inactiveIds = registries
    .filter((registry) => registry.status !== "active")
    .map((registry) => registry.universityId);
  if (inactiveIds.length) {
    throw new Error(`Inactive student Registry records cannot be enrolled: ${inactiveIds.join(", ")}. No changes were made.`);
  }

  return registries;
};

const getTargetProfiles = async (classDoc, registries, session) => {
  const registryIds = registries.map((registry) => registry._id);
  const profiles = await UniversityStudent.find({ registryId: { $in: registryIds } })
    .select("_id registryId classes enrolledCourses")
    .session(session)
    .lean();

  const counts = new Map();
  for (const profile of profiles) {
    const key = String(profile.registryId);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const duplicateRegistryIds = [...counts]
    .filter(([, count]) => count > 1)
    .map(([id]) => id);
  if (duplicateRegistryIds.length) {
    throw new Error(
      `Multiple UniversityStudent profiles refer to Registry IDs ${duplicateRegistryIds.join(", ")}. No changes were made.`
    );
  }

  const profileRegistryIds = new Set(profiles.map((profile) => String(profile.registryId)));
  const missingProfiles = registries.filter(
    (registry) => !profileRegistryIds.has(String(registry._id))
  );
  if (missingProfiles.length) {
    throw new Error(
      `${formatClass(classDoc)} has missing UniversityStudent profiles for Registry IDs ${missingProfiles.map((registry) => registry.universityId).join(", ")}. Run the approved student-provisioning workflow first. No profiles were created.`
    );
  }

  return profiles;
};

const validateReferences = async (classDoc, registries, profiles, session) => {
  const profilesById = new Map(profiles.map((profile) => [String(profile._id), profile]));
  const currentRosterIds = (classDoc.students || []).map(String);
  const duplicateRosterIds = currentRosterIds.filter(
    (id, index) => currentRosterIds.indexOf(id) !== index
  );
  if (duplicateRosterIds.length) {
    throw new Error(`${CLASS_CODE} already contains duplicate student references. No changes were made.`);
  }

  const missingRosterProfiles = currentRosterIds.filter((id) => !profilesById.has(id));
  const otherRosterProfiles = missingRosterProfiles.length
    ? await UniversityStudent.find({ _id: { $in: missingRosterProfiles } })
        .select("_id registryId classes enrolledCourses")
        .session(session)
        .lean()
    : [];
  if (otherRosterProfiles.length !== missingRosterProfiles.length) {
    throw new Error(`${CLASS_CODE} contains dangling student references. No changes were made.`);
  }

  const allAffectedProfiles = [...profiles, ...otherRosterProfiles];
  const allRegistryRefs = allAffectedProfiles.map((profile) => profile.registryId).filter(Boolean);
  if (allRegistryRefs.length !== allAffectedProfiles.length) {
    throw new Error("One or more student profiles do not reference a Registry record. No changes were made.");
  }
  if (new Set(allRegistryRefs.map(String)).size !== allRegistryRefs.length) {
    throw new Error("Multiple student profiles reference the same Registry record. No changes were made.");
  }
  const registryDocs = await Registry.find({ _id: { $in: allRegistryRefs } })
    .select("_id universityId role")
    .session(session)
    .lean();
  if (registryDocs.length !== new Set(allRegistryRefs.map(String)).size) {
    throw new Error("One or more student profiles reference missing Registry records. No changes were made.");
  }
  if (registryDocs.some((registry) => registry.role !== "student")) {
    throw new Error(`${CLASS_CODE} contains a profile linked to a non-student Registry record. No changes were made.`);
  }
  const targetRegistryIds = new Set(registries.map((registry) => String(registry._id)));
  const verifiedTargetIds = new Set(
    registryDocs
      .filter((registry) => targetRegistryIds.has(String(registry._id)) && registry.role === "student")
      .map((registry) => String(registry._id))
  );
  if (verifiedTargetIds.size !== registries.length) {
    throw new Error("A target student profile references an invalid Registry record. No changes were made.");
  }

  const referencedClassIds = profiles.flatMap((profile) => profile.classes || []);
  const referencedClasses = referencedClassIds.length
    ? await Class.find({ _id: { $in: referencedClassIds } }).select("_id").session(session).lean()
    : [];
  if (referencedClasses.length !== new Set(referencedClassIds.map(String)).size) {
    throw new Error("A target student profile references a missing class. No changes were made.");
  }

  const referencedCourseIds = [
    classDoc.courseId._id,
    ...profiles.flatMap((profile) => profile.enrolledCourses || []),
  ];
  const referencedCourses = await Course.find({ _id: { $in: referencedCourseIds } })
    .select("_id")
    .session(session)
    .lean();
  if (referencedCourses.length !== new Set(referencedCourseIds.map(String)).size) {
    throw new Error("A target student profile or class references a missing course. No changes were made.");
  }
};

const prepareAssignment = async (session) => {
  const classDoc = await getOffering(session);
  const registries = await getTargetRegistries(classDoc, session);
  const profiles = await getTargetProfiles(classDoc, registries, session);
  await validateReferences(classDoc, registries, profiles, session);

  const rosterIds = new Set((classDoc.students || []).map(String));
  const newlyEnrolled = profiles.filter((profile) => !rosterIds.has(String(profile._id))).length;
  const classLinksToAdd = profiles.filter(
    (profile) => !(profile.classes || []).some((id) => String(id) === String(classDoc._id))
  ).length;
  const courseLinksToAdd = profiles.filter(
    (profile) => !(profile.enrolledCourses || []).some((id) => String(id) === String(classDoc.courseId._id))
  ).length;
  const resultingRosterSize = rosterIds.size + newlyEnrolled;
  if (resultingRosterSize > classDoc.maxStudents) {
    throw new Error(
      `${formatClass(classDoc)} would exceed its capacity (${resultingRosterSize}/${classDoc.maxStudents}). No changes were made.`
    );
  }

  return {
    classDoc,
    registries,
    profiles,
    newlyEnrolled,
    classLinksToAdd,
    courseLinksToAdd,
  };
};

const applyAssignment = async (session) => {
  const assignment = await prepareAssignment(session);
  const { classDoc, registries, profiles } = assignment;
  const profileIds = profiles.map((profile) => profile._id);

  const classResult = await Class.updateOne(
    { _id: classDoc._id, classCode: CLASS_CODE, status: "active" },
    { $addToSet: { students: { $each: profileIds } } },
    { session }
  );
  if (classResult.matchedCount !== 1) {
    throw new Error(`${CLASS_CODE} changed during assignment. Transaction will be rolled back.`);
  }

  const profileResult = await UniversityStudent.updateMany(
    { _id: { $in: profileIds }, registryId: { $in: registries.map((registry) => registry._id) } },
    {
      $addToSet: {
        classes: classDoc._id,
        enrolledCourses: classDoc.courseId._id,
      },
    },
    { session }
  );
  if (profileResult.matchedCount !== profileIds.length) {
    throw new Error("Student profiles changed during assignment. Transaction will be rolled back.");
  }

  return assignment;
};

const printSummary = (assignment, applied) => {
  const { classDoc, newlyEnrolled, classLinksToAdd, courseLinksToAdd } = assignment;
  console.log(`Verified offering: ${formatClass(classDoc)} — ${classDoc.courseId.courseCode}`);
  console.log(`Students verified: ${STUDENT_IDS[0]}-${STUDENT_IDS.at(-1)} (${STUDENT_IDS.length})`);
  console.log(`New class roster entries: ${newlyEnrolled}`);
  console.log(`Student class links to add: ${classLinksToAdd}; course links to add: ${courseLinksToAdd}`);
  console.log(applied ? "Assignment committed transactionally." : "Dry run only; no records were changed.");
};

const main = async () => {
  const invalidOptions = process.argv.slice(2).filter((option) => !ALLOWED_OPTIONS.has(option));
  if (invalidOptions.length) {
    throw new Error(`Unsupported option(s): ${invalidOptions.join(", ")}`);
  }
  if (APPLY && DRY_RUN) throw new Error("Choose either the default dry run or --apply, not both.");
  if (
    APPLY &&
    !/^mongodb(?:\+srv)?:\/\/[^/]+\/[^/?#]+(?:[/?#]|$)/i.test(process.env.DATABASEURL || "")
  ) {
    throw new Error(
      "DATABASEURL must explicitly name the intended database before applying assignments. No connection or changes were made."
    );
  }

  validateDatabaseUrl(process.env.DATABASEURL);
  await connectDB();
  try {
    if (APPLY) {
      await requireTransactions();
      const session = await mongoose.startSession();
      try {
        let committedAssignment;
        await session.withTransaction(async () => {
          committedAssignment = await applyAssignment(session);
        });
        printSummary(committedAssignment, true);
      } finally {
        await session.endSession();
      }
      return;
    }

    const assignment = await prepareAssignment(null);
    printSummary(assignment, false);
  } finally {
    await mongoose.disconnect();
  }
};

main().catch((error) => {
  console.error(`Student assignment seed failed: ${error.message}`);
  process.exitCode = 1;
});
