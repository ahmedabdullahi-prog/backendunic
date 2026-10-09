import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

dotenv.config({
  path: [
    path.resolve(process.cwd(), '.env'),
    fileURLToPath(new URL('../../.env', import.meta.url)),
  ],
});

export const db = process.env.DATABASEURL;
export const googleClientID = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID;
export const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
export const JWT_SECRET = process.env.JWT_SECRET;
