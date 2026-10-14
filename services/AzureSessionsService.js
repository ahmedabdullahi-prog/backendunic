/**
 * services/AzureSessionsService.js
 *
 * Azure Container Apps Dynamic Sessions – Python code interpreter client.
 *
 * AUTHENTICATION
 * ──────────────
 * The service authenticates using DefaultAzureCredential from @azure/identity.
 * Credential resolution order in production (Azure App Service with managed identity):
 *   1. EnvironmentCredential   – if AZURE_CLIENT_ID / AZURE_CLIENT_SECRET / AZURE_TENANT_ID are set
 *   2. ManagedIdentityCredential – system-assigned or user-assigned MSI (used in App Service)
 *
 * For LOCAL DEVELOPMENT, the easiest approach is to run:
 *   az login
 * Then DefaultAzureCredential will use AzureCliCredential automatically.
 * Alternatively, set AZURE_CLIENT_ID + AZURE_CLIENT_SECRET + AZURE_TENANT_ID for a service principal.
 *
 * The token audience MUST be "https://dynamicsessions.io" as required by the API.
 * See: https://learn.microsoft.com/en-us/azure/container-apps/sessions-code-interpreter
 *
 * ENDPOINT
 * ────────
 * Base: AZURE_SESSION_POOL_ENDPOINT env var (full pool management endpoint URI)
 * Execute: POST {base}/executions?api-version=2025-10-02-preview&identifier={sessionId}
 *
 * IMPORTANT: This service supports PYTHON ONLY.
 * The unicore-code-pool is a Python code interpreter pool. JavaScript, C, C++,
 * and C# are NOT supported by this pool. Those languages must use a separate
 * execution path (e.g. the Docker execution bridge).
 *
 * SECURITY
 * ────────
 * - Credentials are never logged or returned to callers.
 * - Tokens are requested with the narrowest possible audience.
 * - Session identifiers are derived from the authenticated user's ID — never
 *   accepted from untrusted client input.
 * - Code length and output length limits are enforced before and after execution.
 */

import { DefaultAzureCredential } from "@azure/identity";

import {
  MAX_CODE_CHARS,
  MAX_OUTPUT_CHARS,
  TIMEOUT_MS,
} from "./CodeRunnerService.js";

// The Azure Dynamic Sessions API audience for token acquisition.
// This is documented by Microsoft and must not be changed.
const AZURE_SESSIONS_AUDIENCE = "https://dynamicsessions.io";

// The API version used in every request to the sessions REST API.
// Source: https://learn.microsoft.com/en-us/azure/container-apps/sessions-code-interpreter
const API_VERSION = "2025-10-02-preview";

// Singleton credential – reused across requests; @azure/identity handles token caching/refresh.
let _credential = null;

export function getCredential() {
  if (!_credential) {
    _credential = new DefaultAzureCredential();
  }
  return _credential;
}

export function _setCredential(credential) {
  _credential = credential;
}

/**
 * Returns true if the Azure session pool is configured.
 * Requires: AZURE_SESSION_POOL_ENDPOINT
 */
export function isAzureSessionsConfigured() {
  return Boolean(process.env.AZURE_SESSION_POOL_ENDPOINT);
}

/**
 * Fetches a fresh Microsoft Entra token for the sessions audience.
 * The token is cached and refreshed automatically by @azure/identity.
 *
 * @returns {Promise<string>} Bearer token string
 * @throws if credential acquisition fails
 */
async function getAccessToken() {
  const credential = getCredential();
  const tokenResponse = await credential.getToken(AZURE_SESSIONS_AUDIENCE);
  if (!tokenResponse || !tokenResponse.token) {
    throw new Error(
      "[AzureSessions] Failed to obtain access token. " +
        "Ensure the App Service managed identity has the 'Azure ContainerApps Session Executor' role."
    );
  }
  return tokenResponse.token;
}

/**
 * Build the executions URL for the given session identifier.
 * The pool management endpoint already contains the full resource path.
 *
 * @param {string} sessionId - Unique, per-user session identifier
 * @returns {string} Full URL for the executions endpoint
 */
function buildExecutionsUrl(sessionId) {
  const base = process.env.AZURE_SESSION_POOL_ENDPOINT.replace(/\/+$/, "");
  const params = new URLSearchParams({
    "api-version": API_VERSION,
    identifier: sessionId,
  });
  return `${base}/executions?${params.toString()}`;
}

/**
 * Execute Python code in an Azure Dynamic Sessions pool.
 *
 * @param {string} sessionId  - Unique session ID (use authenticated user's ID)
 * @param {string} code       - Python source code to execute
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs]        - Override for request timeout (ms)
 * @param {number} [opts.maxOutputChars]   - Override for output truncation limit
 * @returns {Promise<{ok: boolean, stdout: string, stderr: string, output: string, exitCode: number, executionTime: number}>}
 */
export async function runPythonInAzureSession(sessionId, code, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const maxOutputChars = opts.maxOutputChars ?? MAX_OUTPUT_CHARS;

  // ── Input validation ────────────────────────────────────────────────────────
  if (typeof code !== "string" || code.trim().length === 0) {
    return { ok: false, output: "No code provided.", exitCode: -1, executionTime: 0 };
  }
  if (code.length > MAX_CODE_CHARS) {
    return {
      ok: false,
      output: `Code exceeds the maximum allowed length (${MAX_CODE_CHARS} characters).`,
      exitCode: -1,
      executionTime: 0,
    };
  }
  if (!process.env.AZURE_SESSION_POOL_ENDPOINT) {
    throw new Error("[AzureSessions] AZURE_SESSION_POOL_ENDPOINT is not configured.");
  }

  // ── Token acquisition ───────────────────────────────────────────────────────
  const startTime = Date.now();
  const token = await getAccessToken();
  const url = buildExecutionsUrl(sessionId);

  // ── HTTP request with timeout ───────────────────────────────────────────────
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        // SECURITY: token is never logged
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        codeInputType: "inline",
        executionType: "synchronous",
        code,
      }),
    });
  } catch (err) {
    const executionTime = Date.now() - startTime;
    if (err.name === "AbortError") {
      return {
        ok: false,
        stdout: "",
        stderr: `[Execution timed out after ${Math.round(timeoutMs / 1000)}s]`,
        output: `[Execution timed out after ${Math.round(timeoutMs / 1000)}s]`,
        exitCode: -1,
        executionTime,
        timedOut: true,
        executionStatus: "timed_out",
      };
    }
    // Log without credentials
    console.error("[AzureSessions] Network error calling sessions API:", err.code || err.message);
    throw new Error("Azure Sessions API is temporarily unreachable.");
  } finally {
    clearTimeout(timeoutHandle);
  }

  const serviceLatency = Date.now() - startTime;

  // ── Response handling ───────────────────────────────────────────────────────
  if (response.status === 401 || response.status === 403) {
    // Don't surface auth details to callers
    console.error(
      `[AzureSessions] Auth failure (HTTP ${response.status}). ` +
        "Verify the managed identity has the 'Azure ContainerApps Session Executor' role."
    );
    throw new Error(
      "Code execution service authentication failed. Contact system administrator."
    );
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error(`[AzureSessions] Non-JSON response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const detail = body?.error?.message || body?.message || `HTTP ${response.status}`;
    console.error("[AzureSessions] API error:", detail);
    throw new Error(`Code execution service error: ${detail}`);
  }

  // Azure's synchronous response places streams under `result`; preserve
  // support for the older pool response shape that placed them under
  // `properties`.
  const envelope = body?.properties ?? body ?? {};
  const props = envelope?.result && typeof envelope.result === "object"
    ? envelope.result
    : envelope;
  const stdout = String(props.stdout ?? "");
  const stderr = String(props.stderr ?? "");
  const status = envelope.status ?? props.status ?? props.executionStatus ?? "";

  const truncate = (value) => value.length > maxOutputChars
    ? `${value.slice(0, maxOutputChars)}\n... [output truncated]`
    : value;
  const boundedStdout = truncate(stdout);
  const boundedStderr = truncate(stderr);
  const output = boundedStdout + (
    boundedStderr
      ? `${boundedStdout && !boundedStdout.endsWith("\n") ? "\n" : ""}${boundedStderr}`
      : ""
  );

  // Azure returns "succeeded" for successful executions; anything else is failure
  const succeeded = status === "succeeded" || status === "Succeeded";

  return {
    ok: succeeded,
    stdout: boundedStdout,
    stderr: boundedStderr,
    output,
    exitCode: succeeded ? 0 : 1,
    executionTime: Number.isFinite(Number(props.executionTimeInMilliseconds))
      ? Number(props.executionTimeInMilliseconds)
      : serviceLatency,
    serviceLatency,
    timedOut: false,
    executionStatus: succeeded ? "succeeded" : "failed",
  };
}
