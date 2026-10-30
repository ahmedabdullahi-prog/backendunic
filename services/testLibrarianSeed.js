import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const readCredentialStore = async (path) => {
  try {
    const stored = JSON.parse(await readFile(path, "utf8"));
    if (stored.version !== 1 || typeof stored.accounts !== "object" || !stored.accounts) {
      throw new Error("The librarian test credential file has an invalid format.");
    }
    return stored.accounts;
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
};

export async function seedTestLibrarians({
  UserModel,
  LibrarianModel,
  RegistryModel,
  credentialFile,
  passwordFactory = () => `Aa1!${randomBytes(18).toString("base64url")}`,
  accounts = [
    { librarianId: "L 1", email: "dev.librarian1@unicore.test", username: "devlibrarian1", fullName: "Development Librarian 1" },
    { librarianId: "L 2", email: "dev.librarian2@unicore.test", username: "devlibrarian2", fullName: "Development Librarian 2" },
    { librarianId: "L 3", email: "dev.librarian3@unicore.test", username: "devlibrarian3", fullName: "Development Librarian 3" },
  ],
}) {
  if (!UserModel || !LibrarianModel || !RegistryModel || !credentialFile) {
    throw new Error("User, Librarian, and Registry models and a local credential file are required.");
  }

  const credentials = await readCredentialStore(credentialFile);
  const created = [];
  const skipped = [];
  const existingLibrarians = [];

  const ensureRegistryRecord = async (account, user) => {
    const existing = await RegistryModel.findOne({ universityId: account.librarianId });
    if (existing) {
      if (existing.role !== "librarian" || String(existing.claimedBy || "") !== String(user._id)) {
        throw new Error(
          `Registry ID ${account.librarianId} already exists and is not linked to this librarian account.`
        );
      }
      return;
    }

    const legacy = account.previousLibrarianId
      ? await RegistryModel.findOne({ universityId: account.previousLibrarianId })
      : await RegistryModel.findOne({ claimedBy: user._id, role: "librarian" });
    if (legacy) {
      if (legacy.role !== "librarian" || String(legacy.claimedBy || "") !== String(user._id)) {
        throw new Error(
          `Registry ID ${legacy.universityId} is not linked to this librarian account.`
        );
      }
      legacy.universityId = account.librarianId;
      await legacy.save();
      return;
    }

    await RegistryModel.create({
      universityId: account.librarianId,
      fullName: account.fullName,
      role: "librarian",
      department: "Library Services",
      status: "active",
      password: randomBytes(32).toString("hex"),
      isClaimed: true,
      claimedBy: user._id,
      claimedAt: new Date(),
    });
  };

  for (const account of accounts) {
    const existing = await UserModel.findOne({ email: account.email });
    if (existing) {
      if (existing.role === "librarian") {
        let existingProfile = await LibrarianModel.findOne({ user: existing._id });
        const previousLibrarianId = existingProfile?.librarianId;
        await ensureRegistryRecord({
          ...account,
          fullName: existingProfile?.fullName || existing.fullName || existing.name || account.fullName,
          previousLibrarianId,
        }, existing);

        if (!existingProfile) {
          existingProfile = await LibrarianModel.create({
            user: existing._id,
            librarianId: account.librarianId,
            fullName: existing.fullName || existing.name || account.fullName,
            email: existing.email,
            phone: existing.phone || "",
            username: existing.username || account.username,
            status: existing.status === "active" ? "active" : "inactive",
            createdBy: null,
          });
        } else if (existingProfile.librarianId !== account.librarianId) {
          existingProfile.librarianId = account.librarianId;
          await existingProfile.save();
        }

        const stored = credentials[account.email];
        if (stored) {
          credentials[account.email] = {
            password: typeof stored === "string" ? stored : stored.password,
            librarianId: account.librarianId,
            username: existingProfile.username || account.username,
          };
          await writeFile(
            credentialFile,
            JSON.stringify({ version: 1, accounts: credentials }, null, 2),
            { encoding: "utf8", mode: 0o600 }
          );
        }
        existingLibrarians.push({
          email: account.email,
          username: existingProfile.username || account.username,
          librarianId: account.librarianId,
        });
      }
      if (existing.role !== "librarian") skipped.push(account.email);
      continue;
    }

    const conflictingRegistryRecord = await RegistryModel.findOne({
      universityId: account.librarianId,
    });
    if (conflictingRegistryRecord) {
      throw new Error(
        `Registry ID ${account.librarianId} already exists and is not linked to this librarian account.`
      );
    }

    const stored = credentials[account.email];
    const password = typeof stored === "string" ? stored : stored?.password || passwordFactory();
    credentials[account.email] = {
      password,
      librarianId: account.librarianId,
      username: account.username,
    };
    await writeFile(
      credentialFile,
      JSON.stringify({ version: 1, accounts: credentials }, null, 2),
      { encoding: "utf8", mode: 0o600 }
    );

    await UserModel.create({
      name: account.fullName,
      fullName: account.fullName,
      email: account.email,
      username: account.username,
      password,
      provider: "local",
      role: "librarian",
      status: "active",
      isVerified: true,
      emailVerified: true,
    });
    const user = await UserModel.findOne({ email: account.email });
    await LibrarianModel.create({
      user: user._id,
      librarianId: account.librarianId,
      fullName: account.fullName,
      email: account.email,
      username: account.username,
      status: "active",
      createdBy: null,
    });
    await ensureRegistryRecord(account, user);
    created.push({
      email: account.email,
      username: account.username,
      librarianId: account.librarianId,
      password,
    });
  }

  return { created, skipped, existingLibrarians };
}
