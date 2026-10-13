import { describe, expect, it } from "vitest";
import { validateDatabaseUrl } from "../config/db.js";

describe("DATABASEURL validation", () => {
  it.each([
    "mongodb://127.0.0.1:27017/Unicore",
    "mongodb+srv://readonly:encoded%40password@cluster.example.mongodb.net/Unicore?retryWrites=true",
  ])("accepts MongoDB URI %s", (uri) => {
    expect(() => validateDatabaseUrl(uri)).not.toThrow();
  });

  it.each([undefined, "", "   "])("rejects a missing DATABASEURL", (uri) => {
    expect(() => validateDatabaseUrl(uri)).toThrow(/DATABASEURL is missing/);
  });

  it.each([
    "https://user:secret@example.com/database",
    "mongodb://",
    "mongodb+srv://cluster.example.mongodb.net:27017/Unicore",
    " mongodb://127.0.0.1:27017/Unicore",
  ])("rejects an invalid MongoDB URI", (uri) => {
    expect(() => validateDatabaseUrl(uri)).toThrow(/DATABASEURL is invalid/);
  });

  it("does not echo credentials from invalid URIs", () => {
    try {
      validateDatabaseUrl("https://user:secret@example.com/database");
      throw new Error("expected validation failure");
    } catch (error) {
      expect(error.message).toMatch(/DATABASEURL is invalid/);
      expect(error.message).not.toContain("secret");
    }
  });
});
