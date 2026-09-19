import dotenv from 'dotenv';

dotenv.config();

export const db = process.env.DATABASEURL || "mongodb://127.0.0.1:27017/Unicore";
export const googleClientID = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID;
export const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
export const JWT_SECRET = process.env.JWT_SECRET;
