import { describe, expect, it } from "vitest";
import { demuxLogs } from "../services/CodeRunnerService.js";

function frame(streamType, value) {
  const payload = Buffer.from(value);
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe("CodeRunner output streams", () => {
  it("keeps stdout and stderr separate and preserves multiline text", () => {
    const result = demuxLogs(Buffer.concat([
      frame(1, "first line\nsecond line\n"),
      frame(2, "RuntimeError: failed\n"),
    ]));
    expect(result).toEqual({
      stdout: "first line\nsecond line\n",
      stderr: "RuntimeError: failed\n",
    });
  });

  it("returns empty streams for an empty process output", () => {
    expect(demuxLogs(Buffer.alloc(0))).toEqual({ stdout: "", stderr: "" });
  });
});
