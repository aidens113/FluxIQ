// A trace's payload is screened whole however deep it nests, in time in step with its size.
import { describe, expect, it } from "vitest";
import type { JsonValue } from "@fluxiq/contracts/core";
import { jsonText } from "@fluxiq/contracts/json";
import { environmentWorkGrowth } from "../../../environment-nodes/tests/growth.ts";
import { screenAutomationStudioGatewayTracePayload } from "../payload-screen.ts";

const KEY = "sk-live-abcdefghijklmnopqrstuvwxyz123456";

describe("a trace payload", () => {
  it.each([1_000, 10_000])("nested %i deep is kept whole but for what is screened at its innermost", (levels) => {
    const nested = (inner: JsonValue): JsonValue => {
      let value = inner;
      for (let level = 1; level < levels; level += 1) value = { at: [value] };
      return value;
    };
    const kept = screenAutomationStudioGatewayTracePayload({ encoding: "json", value: nested({ said: "inner" }) });
    expect(jsonText(kept.payload) === jsonText({ encoding: "json", value: nested({ said: "inner" }) })).toBe(true);
    const screened = jsonText(screenAutomationStudioGatewayTracePayload({ encoding: "json", value: nested({ said: `key ${KEY}`, kept: "inner" }) }).payload);
    expect(screened).not.toContain(KEY);
    expect(screened).toContain("inner");
  });

  it("whose every key is screened takes time in step with how many there are", () => {
    const prepare = (size: number) => {
      const value = Object.fromEntries(Array.from({ length: size }, (_, at) => [`${KEY}${at}`, 1]));
      return () => screenAutomationStudioGatewayTracePayload({ encoding: "json", value });
    };
    expect(environmentWorkGrowth(prepare, 400, 4_000)).toBeLessThan(4);
  }, 60_000);
});
