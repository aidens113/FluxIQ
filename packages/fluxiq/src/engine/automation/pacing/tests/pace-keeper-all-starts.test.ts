// The pace keeper weighs every start of a node in its run, not only the latest 32 (t1131).
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import { automationStudioPaceKeeper } from "../index.ts";
import { automationStudioSustainablePaceMs } from "../sustainable-pace.ts";

const node: AutomationStudioFlowNode = { id: "act", definitionId: "custom.act" };

describe("a limit that only more than 32 starts explain", () => {
  it("is inferred from all of the run's starts", () => {
    // The site lets 40 acts through in any 15 s: 41 starts 100 ms apart, the 41st refused, its place free at 15 s.
    const keeper = automationStudioPaceKeeper();
    for (let index = 0; index <= 40; index += 1) keeper.started(node, index * 100);
    const learned = keeper.learn(node, 11_000, 4_000);
    // 40 acts in 15 s, with the tenth's margin: ceil(15 000 * 1.1 / 40). Kept to the latest 32, it read 501.
    expect(learned).toBe(413);
  });

  it("weighs thousands of starts in one pass per window", () => {
    const letThrough = Array.from({ length: 5_000 }, (_, index) => index * 10);
    const started = Date.now();
    expect(automationStudioSustainablePaceMs({ letThrough, freeAt: 60_000 })).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
