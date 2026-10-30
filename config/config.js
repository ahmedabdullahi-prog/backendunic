import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const configDirectory = path.dirname(fileURLToPath(import.meta.url));
export const backendEnvPath = path.resolve(configDirectory, "../.env");

// Resolve from this module so startup does not depend on process.cwd().
// Existing process environment values intentionally take precedence over .env.
dotenv.config({ path: backendEnvPath });

export const db = process.env.DATABASEURL;
export const googleClientID = process.env.GOOGLE_CLIENT_ID;
export const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
export const JWT_SECRET = process.env.JWT_SECRET;
