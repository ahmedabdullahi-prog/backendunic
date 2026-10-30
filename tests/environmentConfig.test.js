import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { backendEnvPath } from "../config/config.js";

describe("backend environment loading", () => {
  it("resolves backendunic/.env relative to config.js, not process.cwd()", () => {
    const configDirectory = path.dirname(fileURLToPath(import.meta.url));
    const expectedPath = path.resolve(configDirectory, "../.env");

    expect(backendEnvPath).toBe(expectedPath);
  });
});
