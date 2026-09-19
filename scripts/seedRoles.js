import mongoose from "mongoose";
import dotenv from "dotenv";
import Role from "../model/userrole.js";

dotenv.config();

async function seed() {
  try {
    await mongoose.connect(process.env.DATABASEURL);

    console.log("Connected to MongoDB");

    await Role.seedDefaults();

    console.log("Roles updated successfully");

    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

seed();