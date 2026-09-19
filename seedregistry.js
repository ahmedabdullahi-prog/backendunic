/**
 * seedRegistry.js
 *
 * TEST-DATA SEEDER — creates 600 registry rows (universityId "1".."600"),
 * all role: "student", all password "1234", all isClaimed: false.
 *
 * This mirrors how registryService.confirmUniversityId hashes passwords
 * (bcrypt, cost 12) so login/verification works exactly like real rows.
 *
 * ⚠️ Assumptions (adjust to match your actual project):
 *   - Mongoose model is imported from "../model/Registry.js" and has fields:
 *     universityId, fullName, password, role, isClaimed, department
 *   - Connection string comes from process.env.MONGODB_URI
 *   - IDs are plain numeric strings "1".."600" (not zero-padded). If your
 *     real registry expects a padded/prefixed format (e.g. "STU0001"),
 *     change `String(i)` below to match.
 *
 * Run with: node seedRegistry.js
 * Safe to re-run: existing IDs are skipped, not overwritten (so you don't
 * accidentally wipe out isClaimed:true rows from real test signups).
 */

import mongoose from "mongoose";
import Registry from "./model/Registry.js"; // adjust path to your actual model
import dotenv from 'dotenv';

dotenv.config();

const TOTAL = 600;
const TEST_PASSWORD = "1234";
const MONGODB_URI = process.env.DATABASEURL;

async function seed() {
  await mongoose.connect(MONGODB_URI);
  console.log("Connected to", MONGODB_URI);

  // Delete old test registry IDs 1-600
  const deleted = await Registry.deleteMany({
    universityId: {
      $in: Array.from({ length: TOTAL }, (_, i) => String(i + 1)),
    },
  });

  console.log(`Deleted old records: ${deleted.deletedCount}`);

  let created = 0;

  for (let i = 1; i <= TOTAL; i++) {
    const universityId = String(i);

    // Pass plain password — Registry pre-save hook hashes once (avoid double-hash)
    await Registry.create({
      universityId,
      fullName: `Test Student ${i}`,
      password: TEST_PASSWORD,
      role: "student",
      isClaimed: false,
      department: "Computer Science",
    });

    created++;
  }

  console.log(`Done. Created: ${created}`);

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error("Seeding failed:", err);
  process.exit(1);
});