import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const envPath = fileURLToPath(new URL('../../.env', import.meta.url));
const envResult = dotenv.config({ path: envPath });

if (envResult.error && envResult.error.code !== 'ENOENT') {
  throw envResult.error;
}

if (envResult.parsed) {
  for (const [key, value] of Object.entries(envResult.parsed)) {
    if (!process.env[key]?.trim()) process.env[key] = value;
  }
}

const isProductionEnvironment = () =>
  process.env.NODE_ENV === 'production' ||
  process.env.RENDER === 'true' ||
  process.env.VERCEL === '1' ||
  Boolean(process.env.WEBSITE_SITE_NAME || process.env.WEBSITE_INSTANCE_ID);

if (process.env.NODE_ENV === 'development' && !isProductionEnvironment()) {
  const localEnv = dotenv.config({
    path: path.resolve(process.cwd(), '.env.local'),
    processEnv: {},
  });

  if (localEnv.error && localEnv.error.code !== 'ENOENT') {
    throw localEnv.error;
  }

  const localTurnstileSecret = localEnv.parsed?.TURNSTILE_SECRET_KEY?.trim();
  if (localTurnstileSecret) {
    process.env.TURNSTILE_SECRET_KEY = localTurnstileSecret;
  }
}

export const db = process.env.DATABASEURL;
export const googleClientID = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID;
export const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
export const JWT_SECRET = process.env.JWT_SECRET;
