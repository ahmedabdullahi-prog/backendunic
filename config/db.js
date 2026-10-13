import mongoose from "mongoose";
import { MongoClient } from "mongodb";
import { db } from "./config.js";
import chalk from "chalk";

export function validateDatabaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("DATABASEURL is missing. Set it in Backend/.env to your MongoDB connection string.");
  }

  if (value !== value.trim() || /\s/.test(value)) {
    throw new Error("DATABASEURL is invalid. Provide a valid mongodb:// or mongodb+srv:// URI.");
  }

  if (!/^mongodb(?:\+srv)?:\/\//i.test(value)) {
    throw new Error("DATABASEURL is invalid. Provide a valid mongodb:// or mongodb+srv:// URI.");
  }

  try {
    new MongoClient(value);
  } catch {
    throw new Error("DATABASEURL is invalid. Provide a valid mongodb:// or mongodb+srv:// URI.");
  }
}

/**
 * Connect to MongoDB.
 * Startup waits for this connection so the server cannot accept database
 * requests while Mongoose is still buffering operations.
 */
export async function connectDB() {
  validateDatabaseUrl(db);

  try {
    await mongoose.connect(db, {
      serverSelectionTimeoutMS: 12_000,
      connectTimeoutMS: 12_000,
    });

    console.log(
      ` ${chalk.green("Connected to the database successfully")} (${mongoose.connection.host}/${mongoose.connection.name})`
    );

    mongoose.connection.on("disconnected", () => {
      console.error(chalk.red(" MongoDB disconnected"));
    });
    mongoose.connection.on("error", () => {
      console.error(chalk.red(" MongoDB connection error."));
    });
  } catch {
    console.error(` ${chalk.red("Error connecting to the database.")}`);
    console.error(
      chalk.yellow(
        "\n Fix checklist:\n" +
          "  1. Atlas → Network Access → allow only the trusted client IPs\n" +
          "  2. Atlas → Database → confirm the cluster is not PAUSED\n" +
          "  3. Set DATABASEURL in Backend/.env or the workspace-root .env\n" +
          "  4. Prefer mongodb+srv://... from the Atlas UI Connect button\n" +
          "  5. Restart the backend after fixing\n"
      )
    );
    throw new Error("MongoDB connection failed. Check DATABASEURL and database network access.");
  }
}
