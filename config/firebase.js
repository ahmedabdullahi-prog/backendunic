/**
 * Firebase Admin SDK Initialization
 *
 * Initializes the Firebase Admin SDK using a service-account credential.
 * The Admin SDK is used exclusively on the backend to send push notifications
 * via the modern FCM HTTP v1 API.
 *
 * firebase-admin v13+ uses named exports (no default .credential object).
 *
 * CREDENTIAL LOADING ORDER
 * ────────────────────────
 * 1. FIREBASE_SERVICE_ACCOUNT_JSON environment variable (required in CI / production /
 *    any environment where the JSON key file is not present on disk).
 *    Set this to the entire JSON content of the service-account key file.
 *    In GitHub Actions, store it as a repository secret and expose it via:
 *
 *      env:
 *        FIREBASE_SERVICE_ACCOUNT_JSON: ${{ secrets.FIREBASE_SERVICE_ACCOUNT_JSON }}
 *
 *    In Azure App Service, add it as an Application Setting (environment variable).
 *
 * 2. Local JSON key file fallback — ONLY for developer workstations.
 *    The key file is .gitignored and must NEVER be committed to the repository.
 *    If the env var is absent and NODE_ENV is not 'production', this path is
 *    attempted as a convenience. A warning is printed to stderr so the developer
 *    knows to migrate to the env-var approach.
 *
 * SECURITY: The service-account JSON key MUST NOT be committed to Git,
 * exposed in logs, or bundled into deployment artifacts.
 */

import { initializeApp, getApps, cert, getApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let messagingInstance = null;

const initializeFirebaseAdmin = () => {
  // Already initialized — return existing app.
  if (getApps().length > 0) {
    return getApp();
  }

  try {
    let credential;

    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      // ── Path 1: environment variable (CI / production) ────────────────────
      const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      credential = cert(serviceAccount);
      console.log("[Firebase Admin] Using FIREBASE_SERVICE_ACCOUNT_JSON env variable.");
    } else if (process.env.NODE_ENV !== "production") {
      // ── Path 2: local key-file fallback (developer workstations ONLY) ─────
      console.warn(
        "[Firebase Admin] WARNING: FIREBASE_SERVICE_ACCOUNT_JSON is not set. " +
        "Falling back to the local key file. " +
        "This path is for local development only. " +
        "Set the environment variable before deploying."
      );
      const require = createRequire(import.meta.url);
      const serviceAccountPath = path.resolve(
        __dirname,
        "../wert-75e49-firebase-adminsdk-fbsvc-169bacc576.json"
      );
      const serviceAccount = require(serviceAccountPath);
      credential = cert(serviceAccount);
      console.log("[Firebase Admin] Using local key file:", serviceAccountPath);
    } else {
      // ── Path 3: production without the env var — fail loudly ──────────────
      console.error(
        "[Firebase Admin] FATAL: FIREBASE_SERVICE_ACCOUNT_JSON is not set " +
        "and NODE_ENV is 'production'. Firebase Admin SDK cannot be initialized. " +
        "Add the secret to GitHub Actions / Azure App Service Application Settings."
      );
      return null;
    }

    const app = initializeApp({
      credential,
      projectId: process.env.FIREBASE_PROJECT_ID || "wert-75e49",
    });

    console.log(
      "[Firebase Admin] Initialized successfully. Project:",
      process.env.FIREBASE_PROJECT_ID || "wert-75e49"
    );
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
