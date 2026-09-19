import mongoose from "mongoose";
import { db } from "./config.js";
import chalk from "chalk";

/**
 * Connect to MongoDB.
 * If this fails, API routes that touch User/Book/etc. throw:
 *   "Operation `users.findOne()` buffering timed out after 10000ms"
 * because Mongoose queues queries until a connection exists.
 */
export async function connectDB() {
  if (!db) {
    throw new Error(
      "DATABASEURL is missing. Set it in Backend/.env (MongoDB Atlas connection string)."
    );
  }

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
    mongoose.connection.on("error", (err) => {
      console.error(chalk.red(" MongoDB error:"), err.message);
    });
  } catch (error) {
    console.error(` ${chalk.red("Error connecting to the database:")} ${error.message}`);
    console.error(
      chalk.yellow(
        "\n Fix checklist:\n" +
          "  1. Atlas → Network Access → add your current IP (or 0.0.0.0/0 for local/dev)\n" +
          "  2. Atlas → Database → confirm the cluster is not PAUSED\n" +
          "  3. Copy a fresh connection string into Backend/.env as DATABASEURL\n" +
          "  4. Prefer mongodb+srv://... from the Atlas UI Connect button\n" +
          "  5. Restart the backend after fixing\n"
      )
    );
    throw error;
  }
}
