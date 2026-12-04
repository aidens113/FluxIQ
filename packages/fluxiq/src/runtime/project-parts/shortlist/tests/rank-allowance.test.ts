// The known-parts shortlist offers every part while the list fits the model-view allowance, and past
// it the best that fit, with how many it left out in plain words.
import type { AutomationStudioSubflowCard } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import { automationStudioKnownPartsOf } from "../index.ts";

function card(partId: string, purpose = "Does a thing"): AutomationStudioSubflowCard {
  return {
    partId, version: 1, name: `Part ${partId}`, purpose, sites: ["https://shop.example"], inputs: [], outputs: [], fixedValues: [], lastingClasses: [], calls: [], shapeHash: partId.padEnd(64, "0"),
    trust: { tier: "unproven", counts: { judgedYes: 0, zeroModelRuns: 0, failures: 0 } }
  } as AutomationStudioSubflowCard;
}

describe("the known-parts shortlist and the allowance", () => {
  it("offers twenty parts whole", () => {
    const shortlist = automationStudioKnownPartsOf({ candidates: Array.from({ length: 20 }, (_, index) => ({ card: card(`p${index}`), textRank: index })), askedClasses: [] });
    expect(shortlist?.parts).toHaveLength(20);
    expect(shortlist?.leftOut).toBeUndefined();
  });

  it("offers the best parts that fit past the allowance and says how many it left out", () => {
    const candidates = Array.from({ length: 80 }, (_, index) => ({ card: card(`p${index}`, "detail ".repeat(3_000)), textRank: index }));
    const shortlist = automationStudioKnownPartsOf({ candidates, askedClasses: [] })!;
    expect(shortlist.parts[0]!.partId).toBe("p0");
    expect(shortlist.leftOut).toBeGreaterThan(0);
    expect(shortlist.parts.length + shortlist.leftOut!).toBe(80);
    expect(shortlist.leftOutSaid).toContain(`${shortlist.leftOut} more saved parts`);
  });
});
