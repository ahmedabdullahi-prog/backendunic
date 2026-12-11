import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import {
  buildSebPlist,
  createSebConfig,
  createSebSettings,
  getSebConfigKey,
  getSebQuitPassword,
  toSebDeepLink,
} from "../utils/Sebconfig.js";

function parseSebPlist(plist) {
  const source = plist.replace(/<\?xml[^?]*\?>|<!DOCTYPE[^>]*>/gu, "");
  const tokens = [...source.matchAll(/<\/?([A-Za-z]+)(?:\s+[^>]*)?\/?>|([^<]+)/gu)]
    .map(([raw, tag, text]) => tag
      ? { tag: tag.toLowerCase(), closing: raw.startsWith("</") }
      : { text: text.trim() })
    .filter((token) => token.tag || token.text);
  let index = 0;

  const readValue = () => {
    const token = tokens[index++];
    if (!token?.tag || token.closing) throw new Error("Invalid generated SEB plist.");
    if (token.tag === "true" || token.tag === "false") return token.tag === "true";
    if (token.tag === "dict") {
      const value = {};
      while (tokens[index]?.tag !== "dict" || !tokens[index]?.closing) {
        const key = readValue();
        value[key] = readValue();
      }
      index += 1;
      return value;
    }
    if (token.tag === "array") {
      const value = [];
      while (tokens[index]?.tag !== "array" || !tokens[index]?.closing) {
        value.push(readValue());
      }
      index += 1;
      return value;
    }
    if (!["key", "string", "data", "integer", "real"].includes(token.tag)) {
      throw new Error(`Unsupported generated SEB plist value: ${token.tag}`);
    }
    const text = tokens[index++]?.text ?? "";
    if (tokens[index++]?.tag !== token.tag || !tokens[index - 1]?.closing) {
      throw new Error("Invalid generated SEB plist value.");
    }
    const decoded = text
      .replace(/&quot;/gu, "\"")
      .replace(/&apos;/gu, "'")
      .replace(/&gt;/gu, ">")
      .replace(/&lt;/gu, "<")
      .replace(/&amp;/gu, "&");
    if (token.tag === "data") return Buffer.from(decoded, "base64");
    if (token.tag === "integer" || token.tag === "real") return Number(decoded);
    return decoded;
  };

  if (tokens[index++]?.tag !== "plist") throw new Error("Invalid generated SEB plist.");
  const settings = readValue();
  if (tokens[index]?.tag !== "plist" || !tokens[index]?.closing) {
    throw new Error("Invalid generated SEB plist.");
  }
  return settings;
}

describe("Safe Exam Browser configuration", () => {
  it("uses SEB's protocol handler for secure and local configuration URLs", () => {
    expect(toSebDeepLink("https://www.unicores.tech/api/v1/exams/config.seb"))
      .toBe("sebs://www.unicores.tech/api/v1/exams/config.seb");
    expect(toSebDeepLink("http://localhost:5173/api/v1/exams/config.seb"))
      .toBe("seb://localhost:5173/api/v1/exams/config.seb");
  });

  it("uses the documented sorted SEB-JSON Config Key checksum", () => {
    const settings = {
      startURL: "https://exams.example/exam",
      originatorVersion: "SEB 3",
      sendBrowserExamKey: true,
    };

    expect(getSebConfigKey(settings))
      .toBe("562b5ffc4f84c9fa8cb8561c931280201b6832014e8ff1a041c32c0ff15b0b11");
  });

  it("hashes the exact settings used for the generated plist using SEB-JSON string rules", () => {
    const startUrl = "https://www.unicores.tech/exam-session/attempt?sebLaunchToken=opaque";
    const salt = Buffer.from("independent-config-key-fixture");
    const origins = ["https://apii.unicores.tech"];
    const quitUrl = "https://www.unicores.tech/exam-session/attempt?sebQuit=opaque";
    const quitPassword = "independent-test-password";
    const config = createSebConfig(startUrl, salt, origins, quitUrl, quitPassword);

    const parsedPlistSettings = parseSebPlist(config.plist);
    const serializeIndependently = (value) => {
      if (Buffer.isBuffer(value)) return `"${value.toString("base64")}"`;
      if (typeof value === "string") return `"${value}"`;
      if (typeof value === "boolean") return value ? "true" : "false";
      if (typeof value === "number") return String(value);
      if (Array.isArray(value)) {
        return `[${value.map(serializeIndependently).join(",")}]`;
      }
      if (value && typeof value === "object") {
        return `{${Object.keys(value)
          .filter((key) => key.toLowerCase() !== "originatorversion")
          .filter((key) => {
            const child = value[key];
            return !(
              child &&
              typeof child === "object" &&
              !Array.isArray(child) &&
              !Buffer.isBuffer(child) &&
              Object.keys(child).length === 0
            );
          })
          .sort((left, right) => left.localeCompare(right, "en-US"))
          .map((key) => `"${key}":${serializeIndependently(value[key])}`)
          .join(",")}}`;
      }
      throw new TypeError("Unexpected value in the generated SEB settings.");
    };
    const independentlyCalculatedHash = crypto
      .createHash("sha256")
      .update(serializeIndependently(parsedPlistSettings), "utf8")
      .digest("hex");

    expect(parsedPlistSettings.startURL).toBe(startUrl);
    expect(parsedPlistSettings.examKeySalt).toEqual(salt);
    const sebJson = serializeIndependently(parsedPlistSettings);
    expect(sebJson)
      .toContain('"expression":"^https://www\\.unicores\\.tech(?:/|$)"');
    expect(sebJson.indexOf('"startURL"'))
      .toBeLessThan(sebJson.indexOf('"URLFilterEnable"'));
    expect(config.configKey).toBe(independentlyCalculatedHash);
  });

  it("generates an SEB plist with the same launch settings and modern WebView support", () => {
    const startUrl = "https://exams.example/exam?sebLaunchToken=abc";
    const quitUrl = "https://exams.example/exam?sebQuit=opaque";
    const quitPassword = "development-quit-password";
    const salt = Buffer.from("launch-salt");
    const settings = createSebSettings(startUrl, salt, [], quitUrl, quitPassword);
    const plist = buildSebPlist(startUrl, salt, [], quitUrl, quitPassword);

    expect(settings.sendBrowserExamKey).toBe(true);
    expect(settings).not.toHaveProperty("sendConfigKey");
    expect(settings.browserWindowWebView).toBe(2);
    expect(settings.startURL).toBe(startUrl);
    expect(settings.examKeySalt).toEqual(salt);
    expect(settings.allowQuit).toBe(true);
    expect(settings.quitURL).toBe(quitUrl);
    expect(settings.quitURLConfirm).toBe(false);
    const hashedQuitPassword = crypto
      .createHash("sha256")
      .update(quitPassword, "utf8")
      .digest("hex")
      .toUpperCase();
    expect(settings.hashedQuitPassword).toBe(hashedQuitPassword);
    expect(settings).not.toHaveProperty("quitPassword");
    expect(plist).toContain("<key>sendBrowserExamKey</key><true/>");
    expect(plist).not.toContain("<key>sendConfigKey</key>");
    expect(plist).toContain("<key>browserWindowWebView</key><integer>2</integer>");
    expect(plist).toContain("<key>examKeySalt</key><data>bGF1bmNoLXNhbHQ=</data>");
    expect(plist).toContain("<key>startURL</key><string>https://exams.example/exam?sebLaunchToken=abc</string>");
    expect(plist).toContain("<key>quitURL</key><string>https://exams.example/exam?sebQuit=opaque</string>");
    expect(plist).toContain("<key>quitURLConfirm</key><false/>");
    expect(plist).toContain(
      `<key>hashedQuitPassword</key><string>${hashedQuitPassword}</string>`,
    );
    expect(plist).not.toContain(quitPassword);
  });

  it("uses the temporary development password but requires a strong production secret", () => {
    expect(getSebQuitPassword({ NODE_ENV: "development" })).toBe("123");
    expect(getSebQuitPassword({
      NODE_ENV: "development",
      SEB_QUIT_PASSWORD: "custom-development-password",
    })).toBe("custom-development-password");
    expect(getSebQuitPassword({
      NODE_ENV: "production",
      SEB_QUIT_PASSWORD: "prod-quit-password-with-32-chars",
    })).toBe("prod-quit-password-with-32-chars");
    expect(() => getSebQuitPassword({ NODE_ENV: "production" }))
      .toThrow("SEB_QUIT_PASSWORD must be configured");
    expect(() => getSebQuitPassword({
      NODE_ENV: "production",
      SEB_QUIT_PASSWORD: "123",
    })).toThrow("SEB_QUIT_PASSWORD must be configured");
    expect(() => getSebQuitPassword({
      WEBSITE_SITE_NAME: "unicores-api",
      SEB_QUIT_PASSWORD: "too-short",
    })).toThrow("SEB_QUIT_PASSWORD must be configured");
  });
});
