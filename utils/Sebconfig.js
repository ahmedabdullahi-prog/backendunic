import crypto from "node:crypto";
import { AppError } from "./AppError.js";

const isProductionEnvironment = (env) =>
  env.NODE_ENV === "production" ||
  env.RENDER === "true" ||
  env.VERCEL === "1" ||
  Boolean(env.WEBSITE_SITE_NAME || env.WEBSITE_INSTANCE_ID);

export function getSebQuitPassword(env = process.env) {
  const configuredPassword = env.SEB_QUIT_PASSWORD?.trim();
  if (isProductionEnvironment(env)) {
    if (
      !configuredPassword ||
      configuredPassword === "123" ||
      configuredPassword.length < 16
    ) {
      throw new AppError(
        "SEB_QUIT_PASSWORD must be configured with a unique value of at least 16 characters in production.",
        503,
      );
    }
    return configuredPassword;
  }
  return configuredPassword || "123";
}

const escapeXml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

function sortSettings(value) {
  if (Array.isArray(value)) return value.map(sortSettings);
  if (Buffer.isBuffer(value)) return value.toString("base64");
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortSettings(value[key])]),
  );
}

function serializeSebJson(settings) {
  const hashedSettings = Object.fromEntries(
    Object.entries(settings).filter(([key]) => key !== "originatorVersion"),
  );
  return JSON.stringify(sortSettings(hashedSettings));
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getAllowedOrigins(startUrl, configuredOrigins) {
  const origins = new Set([new URL(startUrl).origin]);
  configuredOrigins.forEach((value) => {
    if (typeof value !== "string" || !value.trim()) return;
    try {
      origins.add(new URL(value).origin);
    } catch {
      throw new Error(`Invalid SEB allowed origin: ${value}`);
    }
  });
  origins.add("https://res.cloudinary.com");

  return [...origins].map((origin) => ({
    action: 1,
    active: true,
    expression: `^${escapeRegex(origin)}(?:/|$)`,
    regex: true,
  }));
}

export function createSebSettings(
  startUrl,
  examKeySalt = crypto.randomBytes(24),
  configuredOrigins = [],
  quitUrl = "",
  quitPassword = "",
) {
  const salt = Buffer.isBuffer(examKeySalt)
    ? examKeySalt
    : Buffer.from(String(examKeySalt), "utf8");

  const settings = {
    allowQuit: Boolean(quitPassword),
    allowSpellCheck: false,
    allowSwitchToApplications: false,
    browserWindowAllowReload: false,
    browserWindowWebView: 2,
    enableAltEsc: false,
    enableAltF4: false,
    enableAltTab: false,
    enableCtrlEsc: false,
    enableEsc: false,
    enableF1: false,
    enablePrintScreen: false,
    enableRightMouseClick: false,
    examKeySalt: salt,
    originatorVersion: "SEB 3.10",
    sebConfigPurpose: 0,
    sendBrowserExamKey: true,
    showTaskBar: false,
    startURL: startUrl,
    URLFilterEnable: true,
    URLFilterRules: getAllowedOrigins(startUrl, configuredOrigins),
  };

  if (quitUrl) {
    settings.quitURL = quitUrl;
    settings.quitURLConfirm = false;
  }
  if (quitPassword) settings.quitPassword = quitPassword;
  return settings;
}

export function getSebConfigKey(settings) {
  return crypto
    .createHash("sha256")
    .update(serializeSebJson(settings), "utf8")
    .digest("hex");
}

function plistValue(value) {
  if (typeof value === "boolean") return `<${value ? "true" : "false"}/>`;
  if (typeof value === "number" && Number.isInteger(value)) return `<integer>${value}</integer>`;
  if (typeof value === "number") return `<real>${value}</real>`;
  if (Buffer.isBuffer(value)) return `<data>${value.toString("base64")}</data>`;
  if (Array.isArray(value)) {
    return `<array>${value.map(plistValue).join("")}</array>`;
  }
  if (value && typeof value === "object") {
    return `<dict>${Object.entries(value)
      .map(([key, item]) => `<key>${escapeXml(key)}</key>${plistValue(item)}`)
      .join("")}</dict>`;
  }
  return `<string>${escapeXml(value)}</string>`;
}

export function buildSebPlist(startUrl, examKeySalt, configuredOrigins, quitUrl, quitPassword) {
  const settings = createSebSettings(startUrl, examKeySalt, configuredOrigins, quitUrl, quitPassword);
  const entries = Object.entries(settings)
    .map(([key, value]) => `  <key>${escapeXml(key)}</key>${plistValue(value)}`)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${entries}
</dict>
</plist>`;
}

export function toSebDeepLink(httpUrl) {
  if (httpUrl.startsWith("https://")) return `sebs://${httpUrl.slice("https://".length)}`;
  if (httpUrl.startsWith("http://")) return `seb://${httpUrl.slice("http://".length)}`;
  return httpUrl;
}
