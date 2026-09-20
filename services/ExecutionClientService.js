import axios from "axios";

import {
  MAX_CODE_CHARS,
  SUPPORTED_LANGUAGES,
  TIMEOUT_MS,
  validateCodeRequest,
} from "./CodeRunnerService.js";

const REQUEST_TIMEOUT_MS = Number(process.env.EXECUTION_CLIENT_TIMEOUT_MS || TIMEOUT_MS + 5_000);

export function isRemoteExecutionConfigured() {
  return Boolean(process.env.EXECUTION_SERVER_URL && process.env.EXECUTION_SERVER_SECRET);
}

export async function runCodeRemotely(language, code, stdin = "") {
  const validation = validateCodeRequest(language, code);
  if (!validation.ok) {
    return {
      statusCode: validation.statusCode,
      result: { ok: false, output: validation.message, exitCode: -1, executionTime: 0 },
    };
  }

  const baseUrl = process.env.EXECUTION_SERVER_URL.replace(/\/+$/, "");

  try {
    const response = await axios.post(
      `${baseUrl}/execute`,
      { language, code, stdin },
      {
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          Authorization: `Bearer ${process.env.EXECUTION_SERVER_SECRET}`,
          "Content-Type": "application/json",
        },
        maxBodyLength: MAX_CODE_CHARS + 10_000,
        validateStatus: () => true,
      }
    );

    if (response.status === 401 || response.status === 403) {
      console.error("[ExecutionClient] Bridge authentication failed.");
      return {
        statusCode: 503,
        result: { ok: false, output: "Code execution service is unavailable.", exitCode: -1, executionTime: 0 },
      };
    }

    if (response.status >= 400) {
      const safeMessage = response.data?.message || "Code execution service rejected the request.";
      return {
        statusCode: response.status === 400 || response.status === 413 ? 200 : 503,
        result: { ok: false, output: safeMessage, exitCode: -1, executionTime: 0 },
      };
    }

    return { statusCode: 200, result: response.data };
  } catch (err) {
    console.error("[ExecutionClient] Bridge unavailable:", err.code || err.message);
    return {
      statusCode: 503,
      result: {
        ok: false,
        output: "Code execution service is temporarily unavailable. Please try again later.",
        exitCode: -1,
        executionTime: 0,
      },
    };
  }
}

export { SUPPORTED_LANGUAGES };
