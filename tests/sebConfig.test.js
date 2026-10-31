import { describe, expect, it } from "vitest";
import {
  buildSebPlist,
  createSebSettings,
  getSebConfigKey,
  getSebQuitPassword,
  toSebDeepLink,
} from "../utils/Sebconfig.js";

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
    expect(settings.quitPassword).toBe(quitPassword);
    expect(plist).toContain("<key>sendBrowserExamKey</key><true/>");
    expect(plist).not.toContain("<key>sendConfigKey</key>");
    expect(plist).toContain("<key>browserWindowWebView</key><integer>2</integer>");
    expect(plist).toContain("<key>examKeySalt</key><data>bGF1bmNoLXNhbHQ=</data>");
    expect(plist).toContain("<key>startURL</key><string>https://exams.example/exam?sebLaunchToken=abc</string>");
    expect(plist).toContain("<key>quitURL</key><string>https://exams.example/exam?sebQuit=opaque</string>");
    expect(plist).toContain("<key>quitURLConfirm</key><false/>");
    expect(plist).toContain(`<key>quitPassword</key><string>${quitPassword}</string>`);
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
