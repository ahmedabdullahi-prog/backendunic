// seedUniversityStudents.js
// Run from Backend: node seedUniversityStudents.js
// Adds 50 demo university students (skips existing universityId).

import mongoose from "mongoose";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import UniversityStudent from "./model/UniversityStudent.js";

dotenv.config();

const DEFAULT_PASSWORD = "Password123";

const MONGO_URI =
  process.env.DATABASEURL ||
  "mongodb://localhost:27017/E-LibraryTimeReservation";

const departments = [
  "Computer Science",
  "Information Technology",
  "Business Administration",
  "Medicine",
  "Engineering",
];

const firstNames = [
  "Ahmed", "Amina", "Hassan", "Fatima", "Omar",
  "Khadija", "Yusuf", "Maryam", "Ali", "Zahra",
];

const lastNames = [
  "Ali", "Hassan", "Mohamed", "Abdi", "Osman",
  "Farah", "Nur", "Idle", "Warsame", "Hirsi",
];

const students = Array.from({ length: 50 }, (_, i) => {
  const n = i + 1;
  const fn = firstNames[i % firstNames.length];
  const ln = lastNames[Math.floor(i / firstNames.length) % lastNames.length];
  return {
    universityId: `CS2026${String(n).padStart(3, "0")}`,
    fullName: `${fn} ${ln}`,
    gender: i % 3 === 0 ? "Female" : i % 5 === 0 ? "Other" : "Male",
    semester: (i % 8) + 1,
    department: departments[i % departments.length],
    emailLinked: null,
    isClaimed: false,
  };
});

const seed = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected:", MONGO_URI);

    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const s of students) {
      const existing = await UniversityStudent.findOne({ universityId: s.universityId }).select("+password");
      if (!existing) {
        const student = new UniversityStudent({ ...s, password: DEFAULT_PASSWORD });
        await student.save();
        created++;
      } else if (!existing.password) {
        existing.password = DEFAULT_PASSWORD;
        await existing.save();
        updated++;
      } else {
        skipped++;
      }
    }

    const total = await UniversityStudent.countDocuments();
    console.log(`Demo students: ${created} created, ${skipped} already existed.`);
    console.log(`Total in universitystudents: ${total}`);
    console.log("Sample IDs: CS2026001 – CS2026050");

    await mongoose.disconnect();
    console.log("Done.");
  } catch (err) {
    console.error("Seed failed:", err.message);
    process.exit(1);
  }
};

seed();
