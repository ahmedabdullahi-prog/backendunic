import "./config/config.js";
import mongoose from "mongoose";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import User from "./model/User.js";
import Librarian from "./model/Librarian.js";
import Registry from "./model/Registry.js";
import { seedTestLibrarians } from "./services/testLibrarianSeed.js";

const credentialsFile = fileURLToPath(new URL("./.librarian-test-credentials.json", import.meta.url));

async function main() {
  if (process.env.NODE_ENV !== "development" || process.env.ALLOW_TEST_LIBRARIAN_SEED !== "true") {
    throw new Error(
      "Refusing to seed test librarians. Set NODE_ENV=development and ALLOW_TEST_LIBRARIAN_SEED=true for a local development database."
    );
  }
  if (!process.env.DATABASEURL) {
    throw new Error("DATABASEURL is required to seed development librarians.");
  }

  await mongoose.connect(process.env.DATABASEURL);
  try {
    const result = await seedTestLibrarians({
      UserModel: User,
      LibrarianModel: Librarian,
      RegistryModel: Registry,
      credentialFile: credentialsFile,
    });
    for (const account of result.created) {
      console.log(`Created ${account.librarianId} / ${account.username} (${account.email})`);
      console.log(`Temporary password: ${account.password}`);
    }
    for (const account of result.existingLibrarians) {
      console.log(`Existing librarian ready: ${account.librarianId} / ${account.username} (${account.email}); password unchanged.`);
    }
    for (const email of result.skipped) {
      console.log(
        `Skipped existing non-librarian user without changes: ${email}. ` +
        "No Librarian profile or Registry record was created for this user."
      );
    }
    if (result.created.length) {
      console.log(`Credentials saved locally in ${credentialsFile}; keep this ignored file private.`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error("Development librarian seeding failed:", error.message);
    process.exitCode = 1;
  });
}
