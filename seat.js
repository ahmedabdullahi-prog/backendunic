// seat.js — seed and inspect library seats in MongoDB
// Run from Backend folder: node seat.js
// Optional: SEAT_COUNT=40 node seat.js
// Destructive reset (deletes all seats first): node seat.js --reset
// Check current seat data: node seat.js --check

import mongoose from "mongoose";
import dotenv from "dotenv";
import Seats from "./model/Seat.js";
import { isGirlsOnlySeatNumber } from "./constants/seats.js";

dotenv.config();

const MONGO_URI =
  process.env.DATABASEURL ||
  "mongodb://localhost:27017/E-LibraryTimeReservation";

const DEFAULT_SEAT_COUNT = 40;
const envCount = Number(process.env.SEAT_COUNT);
const argCount = process.argv.find((arg) => arg.startsWith("--count="));
const SEAT_COUNT = argCount
  ? Number(argCount.split("=")[1])
  : Number.isInteger(envCount) && envCount > 0
  ? envCount
  : DEFAULT_SEAT_COUNT;

const RESET = process.argv.includes("--reset");
const CHECK = process.argv.includes("--check") || process.argv.includes("--mode=check");

const formatSeatNumber = (seatNumber) => String(seatNumber).padStart(2, "0");

const checkSeats = async () => {
  const seats = await Seats.find().sort({ seatNumber: 1 }).lean();
  const total = seats.length;
  const girlsOnly = seats.filter((seat) => seat.zone === "girls_only").length;
  const general = seats.filter((seat) => seat.zone === "general").length;
  const numericSeats = seats
    .map((seat) => Number(seat.seatNumber))
    .filter((n) => Number.isInteger(n) && n > 0);
  const missing = [];

  for (let n = 1; n <= SEAT_COUNT; n += 1) {
    if (!numericSeats.includes(n)) missing.push(n);
  }

  console.log("Seat check report:");
  console.log(`- Expected count: ${SEAT_COUNT}`);
  console.log(`- Actual seats: ${total}`);
  console.log(`- General zones: ${general}`);
  console.log(`- Girls-only zones: ${girlsOnly}`);
  console.log(`- Missing seat numbers: ${missing.length > 0 ? missing.join(", ") : "none"}`);
  if (missing.length === 0 && total === SEAT_COUNT) {
    console.log("✅ Seat mode check passed.");
  } else {
    console.warn("⚠️ Seat mode check found mismatches.");
  }
};

const seed = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected:", MONGO_URI);

    if (RESET) {
      await Seats.deleteMany({});
      console.log("Cleared all seats (--reset).");
    }

    if (CHECK) {
      await checkSeats();
      await mongoose.disconnect();
      return;
    }

    let created = 0;
    let skipped = 0;

    for (let n = 1; n <= SEAT_COUNT; n += 1) {
      const zone = isGirlsOnlySeatNumber(n) ? "girls_only" : "general";
      const result = await Seats.updateOne(
        { seatNumber: formatSeatNumber(n) },
        {
          $setOnInsert: { seatNumber: formatSeatNumber(n) },
          $set: { zone, isActive: true },
        },
        { upsert: true }
      );
      if (result.upsertedCount > 0) {
        created += 1;
      } else {
        skipped += 1;
      }
    }

    const total = await Seats.countDocuments();
    console.log(`Seats 1–${SEAT_COUNT}: ${created} created, ${skipped} already existed.`);
    console.log(`Total seats in database: ${total}`);
    console.log(`Run 'node seat.js --check' to verify seat mode and missing seats.`);

    await mongoose.disconnect();
    console.log("Done.");
  } catch (err) {
    console.error("Seat script failed:", err.message);
    process.exit(1);
  }
};

seed();
