// What is on screen, read from a request (t1114): where the person is is their client's own string in any environment,
// kept only within what a start may be, and what else the client has open passes as it was sent.

import { describe, expect, it } from "vitest";
import { requestedOnScreen } from "../on-screen.ts";

describe("what the client has open", () => {
  it("carries where the person is as written, whatever environment it names", () => {
    for (const start of ["screen://settings/wifi", "com.example.mail/inbox", "library://account", "https://shop.example/kettles?q=blue"]) {
      expect(requestedOnScreen({ pageUrl: `  ${start}\n` })).toEqual({ pageUrl: start });
    }
  });

  it("leaves out a start longer than a spec's start, one holding a space or a control character, and anything that is not text", () => {
    expect(requestedOnScreen({ pageUrl: `screen://${"a".repeat(2_048)}` })).toEqual({});
    expect(requestedOnScreen({ pageUrl: "screen://home page" })).toEqual({});
    expect(requestedOnScreen({ pageUrl: "screen://home\u0000" })).toEqual({});
    expect(requestedOnScreen({ pageUrl: 42 })).toEqual({});
    expect(requestedOnScreen("screen://home")).toEqual({});
  });

  it("keeps the other things open, trimmed, beside it", () => {
    expect(requestedOnScreen({ flowId: " flow.1 ", recordingId: "recording.1", runId: "", pageUrl: "screen://home" })).toEqual({ flowId: "flow.1", recordingId: "recording.1", pageUrl: "screen://home" });
  });
});
