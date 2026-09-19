/**
 * Firebase Admin SDK Initialization
 *
 * Initializes the Firebase Admin SDK using the service account JSON file.
 * The Admin SDK is used exclusively on the backend to send push notifications
 * via the modern FCM HTTP v1 API.
 *
 * firebase-admin v13+ uses named exports (no default .credential object).
 *
 * SECURITY: The service account JSON file MUST NOT be exposed to the frontend.
 */

import { initializeApp, getApps, cert, getApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let messagingInstance = null;
let initialized = false;

const initializeFirebaseAdmin = () => {
  // Already initialized — return existing app.
  if (getApps().length > 0) {
    return getApp();
  }

  try {
    let credential;

    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      // Load from environment variable (production / Docker)
      const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      credential = cert(serviceAccount);
      console.log("[Firebase Admin] Using FIREBASE_SERVICE_ACCOUNT_JSON env variable");
    } else {
      // Fall back to the bundled service account JSON file in Backend root.
      const require = createRequire(import.meta.url);
      const serviceAccountPath = path.resolve(
        __dirname,
        "../wert-75e49-firebase-adminsdk-fbsvc-169bacc576.json"
      );
      const serviceAccount = require(serviceAccountPath);
      credential = cert(serviceAccount);
      console.log("[Firebase Admin] Using bundled service account JSON:", serviceAccountPath);
    }

    const app = initializeApp({
      credential,
      projectId: process.env.FIREBASE_PROJECT_ID || "wert-75e49",
    });

    initialized = true;
    console.log("[Firebase Admin] Initialized successfully. Project:", process.env.FIREBASE_PROJECT_ID || "wert-75e49");
    return app;
  } catch (err) {
    console.error("[Firebase Admin] Initialization failed:", err.message);
    return null;
  }
};

/**
 * Returns the Firebase Admin Messaging instance.
 * Returns null if Admin SDK could not be initialized.
 */
export const getAdminMessaging = () => {
  if (messagingInstance) return messagingInstance;

  const app = initializeFirebaseAdmin();
  if (!app) return null;

  try {
    messagingInstance = getMessaging(app);
    return messagingInstance;
  } catch (err) {
    console.error("[Firebase Admin] Could not get messaging instance:", err.message);
    return null;
  }
};

// Initialize eagerly at module load time so errors surface on startup
initializeFirebaseAdmin();
