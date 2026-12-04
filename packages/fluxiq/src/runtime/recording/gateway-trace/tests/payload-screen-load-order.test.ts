// The trace payload screen holds its screen whichever module loads first. Loaded first, the environment node rules pull
// in the model harness (their text screen), which reads the loop limits; while the loop limits held the Flow Bootstrap's
// loop bounds, which read the whole `runtime/llm/` barrel, that barrel was evaluated before the harness had finished,
// kept none of the harness's exports, and every later reader of it (this screen) found its screen unbound. Value
// imports first, in that order, as a host or a test may make them.
import { environmentNodeRules } from "../../../environment-nodes/index.ts";
import { screenAutomationStudioGatewayTracePayload } from "../payload-screen.ts";
import { describe, expect, it } from "vitest";

const KEY = "sk-live-abcdefghijklmnopqrstuvwxyz123456";

describe("the trace payload screen, loaded after the environment node rules", () => {
  it("screens a payload", () => {
    expect(typeof environmentNodeRules).toBe("function");
    const screened = screenAutomationStudioGatewayTracePayload({ encoding: "json", value: { said: `key ${KEY}` } });
    expect(JSON.stringify(screened.payload)).not.toContain(KEY);
  });
});
