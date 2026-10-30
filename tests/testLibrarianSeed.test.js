import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedTestLibrarians } from "../services/testLibrarianSeed.js";

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("development librarian seed", () => {
  it("creates three independent librarian profiles once and never resets existing users", async () => {
    const directory = await mkdtemp(join(tmpdir(), "unicore-librarian-seed-"));
    temporaryDirectories.push(directory);
    const credentialFile = join(directory, "credentials.json");
    const users = new Map();
    const profiles = new Map();
    const registries = new Map();
    const UserModel = {
      findOne: vi.fn(async ({ email }) => users.get(email) || null),
      create: vi.fn(async (user) => {
        const saved = { ...user, _id: `user-${users.size + 1}` };
        users.set(saved.email, saved);
        return saved;
      }),
    };
    const LibrarianModel = {
      findOne: vi.fn(async ({ user }) => profiles.get(user) || null),
      create: vi.fn(async (profile) => {
        const saved = { ...profile, _id: `librarian-${profiles.size + 1}` };
        profiles.set(saved.user, saved);
        return saved;
      }),
    };
    const RegistryModel = {
      findOne: vi.fn(async ({ universityId }) => registries.get(universityId) || null),
      create: vi.fn(async (registry) => {
        const saved = { ...registry, _id: `registry-${registries.size + 1}` };
        registries.set(saved.universityId, saved);
        return saved;
      }),
    };
    const passwordFactory = vi.fn(() => "generated-temporary-password");

    const firstRun = await seedTestLibrarians({
      UserModel,
      LibrarianModel,
      RegistryModel,
      credentialFile,
      passwordFactory,
    });
    const firstPasswords = new Map(firstRun.created.map(({ email, password }) => [email, password]));
    const storedCredentials = JSON.parse(await readFile(credentialFile, "utf8"));

    expect(firstRun.created).toHaveLength(3);
    expect(UserModel.create).toHaveBeenCalledTimes(3);
    expect([...users.values()].every((user) => user.role === "librarian")).toBe(true);
    expect([...users.values()].every((user) => user.provider === "local" && user.status === "active")).toBe(true);
    expect([...users.values()].every((user) => !user.universityId && !user.registryId)).toBe(true);
    expect([...profiles.values()].map(({ librarianId }) => librarianId)).toEqual([
      "L 1",
      "L 2",
      "L 3",
    ]);
    expect([...registries.values()].map(({ universityId, role, isClaimed, claimedBy }) => ({
      universityId,
      role,
      isClaimed,
      claimedBy,
    }))).toEqual([
      { universityId: "L 1", role: "librarian", isClaimed: true, claimedBy: "user-1" },
      { universityId: "L 2", role: "librarian", isClaimed: true, claimedBy: "user-2" },
      { universityId: "L 3", role: "librarian", isClaimed: true, claimedBy: "user-3" },
    ]);
    expect([...registries.values()].every(({ password }) => /^[a-f\d]{64}$/i.test(password))).toBe(true);
    expect(Object.keys(storedCredentials.accounts)).toHaveLength(3);

    for (const user of users.values()) user.password = "changed-out-of-band";
    const secondRun = await seedTestLibrarians({
      UserModel,
      LibrarianModel,
      RegistryModel,
      credentialFile,
      passwordFactory,
    });

    expect(secondRun.created).toHaveLength(0);
    expect(secondRun.existingLibrarians).toHaveLength(3);
    expect(secondRun.skipped).toHaveLength(0);
    expect(UserModel.create).toHaveBeenCalledTimes(3);
    expect(LibrarianModel.create).toHaveBeenCalledTimes(3);
    expect(RegistryModel.create).toHaveBeenCalledTimes(3);
    expect(passwordFactory).toHaveBeenCalledTimes(3);
    for (const [email, user] of users) {
      expect(user.password).toBe("changed-out-of-band");
      expect(firstPasswords.has(email)).toBe(true);
    }
  });

  it("refuses to take over a student or teacher Registry ID", async () => {
    const directory = await mkdtemp(join(tmpdir(), "unicore-librarian-seed-"));
    temporaryDirectories.push(directory);
    const UserModel = {
      findOne: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
    };
    const LibrarianModel = { findOne: vi.fn(), create: vi.fn() };
    const RegistryModel = {
      findOne: vi.fn().mockResolvedValue({ universityId: "L 1", role: "student" }),
      create: vi.fn(),
    };

    await expect(seedTestLibrarians({
      UserModel,
      LibrarianModel,
      RegistryModel,
      credentialFile: join(directory, "credentials.json"),
    })).rejects.toThrow("already exists");
    expect(UserModel.create).not.toHaveBeenCalled();
    expect(LibrarianModel.create).not.toHaveBeenCalled();
    expect(RegistryModel.create).not.toHaveBeenCalled();
  });

  it("migrates existing librarian IDs and linked Registry rows without changing passwords", async () => {
    const directory = await mkdtemp(join(tmpdir(), "unicore-librarian-seed-"));
    temporaryDirectories.push(directory);
    const credentialFile = join(directory, "credentials.json");
    const user = {
      _id: "existing-user-1",
      email: "dev.librarian1@unicore.test",
      username: "devlibrarian1",
      role: "librarian",
      status: "active",
      password: "existing-password-hash",
    };
    const users = new Map([[user.email, user]]);
    const profile = {
      _id: "profile-1",
      user: user._id,
      librarianId: "T 1",
      fullName: "Development Librarian 1",
      email: user.email,
      username: user.username,
      status: "active",
      save: vi.fn(async () => {}),
    };
    const profiles = new Map([[user._id, profile]]);
    const legacyRegistry = {
      _id: "registry-1",
      universityId: "T 1",
      role: "librarian",
      claimedBy: user._id,
      save: vi.fn(async function save() {
        registryRows.delete("T 1");
        registryRows.set(this.universityId, this);
      }),
    };
    const registryRows = new Map([["T 1", legacyRegistry]]);
    const UserModel = { findOne: vi.fn(async ({ email }) => users.get(email) || null), create: vi.fn() };
    const LibrarianModel = {
      findOne: vi.fn(async ({ user: userId }) => profiles.get(userId) || null),
      create: vi.fn(),
    };
    const RegistryModel = {
      findOne: vi.fn(async (query) => query.universityId
        ? registryRows.get(query.universityId) || null
        : [...registryRows.values()].find((row) =>
          row.claimedBy === query.claimedBy && row.role === query.role
        ) || null),
      create: vi.fn(),
    };
    await writeFile(
      credentialFile,
      JSON.stringify({
        version: 1,
        accounts: {
          [user.email]: { password: "original-temp-password", librarianId: "T 1", username: user.username },
        },
      }),
      "utf8"
    );

    const result = await seedTestLibrarians({
      UserModel,
      LibrarianModel,
      RegistryModel,
      credentialFile,
      accounts: [{
        librarianId: "L 1",
        email: user.email,
        username: user.username,
        fullName: "Development Librarian 1",
      }],
    });
    const stored = JSON.parse(await readFile(credentialFile, "utf8"));

    expect(result.existingLibrarians).toContainEqual(expect.objectContaining({
      librarianId: "L 1",
      email: user.email,
    }));
    expect(result.skipped).toEqual([]);
    expect(profile.librarianId).toBe("L 1");
    expect(profile.save).toHaveBeenCalledOnce();
    expect(registryRows.has("T 1")).toBe(false);
    expect(registryRows.get("L 1")).toBe(legacyRegistry);
    expect(stored.accounts[user.email]).toEqual({
      password: "original-temp-password",
      librarianId: "L 1",
      username: user.username,
    });
    expect(user.password).toBe("existing-password-hash");
    expect(UserModel.create).not.toHaveBeenCalled();
    expect(LibrarianModel.create).not.toHaveBeenCalled();
    expect(RegistryModel.create).not.toHaveBeenCalled();
  });
});
