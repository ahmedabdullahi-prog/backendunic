import { describe, expect, it } from "vitest";
import { buildSebPlist, createSebSettings, getSebConfigKey } from "../utils/Sebconfig.js";

describe("Safe Exam Browser configuration", () => {
  it("uses the documented sorted SEB-JSON Config Key checksum", () => {
    const settings = {
      startURL: "https://exams.example/exam",
      originatorVersion: "SEB 3",
      sendConfigKey: true,
    };

    expect(getSebConfigKey(settings))
      .toBe("14d4de4dd13df054f9356d4843ac392277640f7e6174491bb2885f80ea654bcd");
  });

  it("generates an SEB plist with the same launch settings and modern WebView support", () => {
    const startUrl = "https://exams.example/exam?sebLaunchToken=abc";
    const salt = Buffer.from("launch-salt");
    const settings = createSebSettings(startUrl, salt);
    const plist = buildSebPlist(startUrl, salt);

    expect(settings.sendBrowserExamKey).toBe(true);
    expect(settings.sendConfigKey).toBe(true);
    expect(settings.browserWindowWebView).toBe(2);
    expect(settings.startURL).toBe(startUrl);
    expect(settings.examKeySalt).toEqual(salt);
    expect(settings.allowQuit).toBe(false);
    expect(plist).toContain("<key>sendBrowserExamKey</key><true/>");
    expect(plist).toContain("<key>sendConfigKey</key><true/>");
    expect(plist).toContain("<key>browserWindowWebView</key><integer>2</integer>");
    expect(plist).toContain("<key>examKeySalt</key><data>bGF1bmNoLXNhbHQ=</data>");
    expect(plist).toContain("<key>startURL</key><string>https://exams.example/exam?sebLaunchToken=abc</string>");
  });
});
