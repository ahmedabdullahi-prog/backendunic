import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import Registry from "./model/Registry.js";
import dotenv from "dotenv";

dotenv.config();

const MONGO_URI = process.env.DATABASEURL;

const seedRegistry = async () => {
  try {
    console.log("🌱 Connecting to MongoDB...");
    console.log("MONGO_URI:", JSON.stringify(MONGO_URI));
    console.log("process.env.DATABASEURL:", JSON.stringify(process.env.DATABASEURL));
    await mongoose.connect(MONGO_URI);
    console.log("✅ Connected to MongoDB");

    console.log("🌱 Seeding registry...");

    const data = [];

    const plainPassword = "Password@123";

    // 🔐 HASH ONCE (IMPORTANT FIX)
    const hashedPassword = await bcrypt.hash(plainPassword, 12);

    // STUDENTS (45)
    for (let i = 0; i < 45; i++) {
      data.push({
        universityId: (42000 + i).toString(),
        fullName: `Student ${i + 1}`,
        role: "student",
        department: "Computer Science",
        gender: i % 2 === 0 ? "male" : "female",
        semester: (i % 8) + 1,
        password: hashedPassword,
        isClaimed: false,
      });
    }

    // TEACHERS (5)
    for (let i = 1; i <= 5; i++) {
      data.push({
        universityId: `T${i}`,
        fullName: `Teacher ${i}`,
        role: "teacher",
        department: "Computer Science",
        gender: i % 2 === 0 ? "male" : "female",
        password: hashedPassword,
        isClaimed: false,
      });
    }

    // CLEAR OLD DATA
    await Registry.deleteMany({});

    // INSERT NEW DATA
    await Registry.insertMany(data);

    console.log("✅ Registry seeded successfully!");
    console.log("Students: 45 | Teachers: 5");

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("❌ Seeding failed:", error);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
};

seedRegistry();