import crypto from "node:crypto";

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

export function createSebSettings(startUrl, examKeySalt = crypto.randomBytes(24)) {
  const salt = Buffer.isBuffer(examKeySalt)
    ? examKeySalt
    : Buffer.from(String(examKeySalt), "utf8");

  return {
    allowQuit: false,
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
    sendConfigKey: true,
    showTaskBar: false,
    startURL: startUrl,
    URLFilterEnable: true,
  };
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
  return `<string>${escapeXml(value)}</string>`;
}

export function buildSebPlist(startUrl, examKeySalt) {
  const settings = createSebSettings(startUrl, examKeySalt);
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
