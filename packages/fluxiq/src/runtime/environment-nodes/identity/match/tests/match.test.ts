import { describe, expect, it } from "vitest";
import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../../defaults.ts";
import { environmentNodeIdentityRecord } from "../../record/index.ts";
import type { EnvironmentNodeRules } from "../../rules/index.ts";
import { KIOSK_RULES, kioskNode } from "../../tests/kiosk-rules.ts";
import { matchEnvironmentNode } from "../index.ts";

const withThresholds = (thresholds: { sameNodeAt?: number; ambiguousWithin?: number }): EnvironmentNodeRules => ({ ...KIOSK_RULES, identity: { ...KIOSK_RULES.identity, ...thresholds } });

describe("matchEnvironmentNode", () => {
  const saved = environmentNodeIdentityRecord(KIOSK_RULES, kioskNode("a", "button", "Pay now", 2, { attributes: { handle: "pay" } }));

  it("matches the one candidate that leads every other by the margin", () => {
    const moved = kioskNode("m", "button", "Pay now", 6, { attributes: { handle: "pay" } });
    const result = matchEnvironmentNode(KIOSK_RULES, saved, [kioskNode("x", "button", "Cancel", 2), moved]);
    expect(result).toMatchObject({ status: "matched", node: moved });
  });

  it("refuses two candidates it cannot tell apart, never guessing", () => {
    const twinA = kioskNode("t1", "button", "Pay now", 4);
    const twinB = kioskNode("t2", "button", "Pay now", 4);
    const result = matchEnvironmentNode(KIOSK_RULES, saved, [twinA, twinB]);
    expect(result).toMatchObject({ status: "ambiguous", nodes: [twinA, twinB] });
  });

  it("refuses a runner-up within the margin, and matches once the declared margin is narrower", () => {
    const best = kioskNode("m", "button", "Pay now", 2, { attributes: { handle: "pay" } });
    const close = kioskNode("n", "button", "Pay", 2, { attributes: { handle: "pay" } });
    expect(matchEnvironmentNode(KIOSK_RULES, saved, [best, close]).status).toBe("ambiguous");
    expect(matchEnvironmentNode(withThresholds({ ambiguousWithin: 0.05 }), saved, [best, close])).toMatchObject({ status: "matched", node: best });
  });

  it("prefers the candidate with the saved handle over one that lacks it but agrees on the rest, which scores below 1", () => {
    const withHandle = kioskNode("m", "button", "Pay now", 2, { attributes: { handle: "pay" } });
    const without = kioskNode("n", "button", "Pay now", 2);
    expect(matchEnvironmentNode(KIOSK_RULES, saved, [without, withHandle])).toMatchObject({ status: "matched", node: withHandle, score: { normalizedScore: 1 } });
    expect(matchEnvironmentNode(KIOSK_RULES, saved, [without])).toMatchObject({ status: "matched", node: without, score: { normalizedScore: 0.679, totalScore: 55, possibleScore: 81 } });
  });

  it("never lets a candidate sharing one low-weight attribute tie or beat the real node", () => {
    const roleOnly = { attributes: { role: "button" } };
    const moved = kioskNode("m", "button", "Pay now", 6, { attributes: { handle: "pay" } });
    expect(matchEnvironmentNode(KIOSK_RULES, saved, [roleOnly, moved])).toMatchObject({ status: "matched", node: moved, score: { normalizedScore: 0.877 } });
    // Alone it is no match: one attribute's share of the saved weight is far below the threshold.
    expect(matchEnvironmentNode(KIOSK_RULES, saved, [roleOnly])).toMatchObject({ status: "none", best: { node: roleOnly, score: { normalizedScore: 0.123, totalScore: 10, possibleScore: 81 } } });
    // Nor does it take the match when the real node has fallen below the threshold.
    const relabelled = kioskNode("r", "link", "Refund", 9, { attributes: { handle: "pay" } });
    expect(matchEnvironmentNode(KIOSK_RULES, saved, [roleOnly, relabelled]).status).toBe("none");
  });

  it("refuses two candidates that differ only in attributes that are undeclared or weigh nothing", () => {
    const extras = (label: string) => ({ note: label, hint: label, extra: label });
    const first = kioskNode("t1", "button", "Pay now", 4, { attributes: extras("first") });
    const second = kioskNode("t2", "button", "Pay now", 4, { attributes: extras("second") });
    const notedSaved = environmentNodeIdentityRecord(KIOSK_RULES, kioskNode("a", "button", "Pay now", 4, { attributes: extras("first") }));
    expect(matchEnvironmentNode(KIOSK_RULES, notedSaved, [first, second]).status).toBe("ambiguous");
  });

  it("finds none below the same-node threshold, and reports the best it saw", () => {
    const result = matchEnvironmentNode(KIOSK_RULES, saved, [kioskNode("x", "switch", "Volume", 9, { attributes: { handle: "volume" } })]);
    expect(result.status).toBe("none");
    if (result.status === "none") expect(result.best?.score.normalizedScore).toBeLessThan(ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt);
  });

  it("matches nothing when the saved side carries nothing weighted, when no candidate shares anything, and from no candidates", () => {
    expect(matchEnvironmentNode(KIOSK_RULES, { attributes: {} }, [kioskNode("x", "button", "Pay", 1)])).toEqual({ status: "none" });
    expect(matchEnvironmentNode(KIOSK_RULES, { attributes: { note: "x", undeclared: "y" } }, [kioskNode("x", "button", "Pay", 1, { attributes: { note: "x" } })])).toEqual({ status: "none" });
    expect(matchEnvironmentNode(withThresholds({ sameNodeAt: 0 }), saved, [{ attributes: { note: "x" } }])).toEqual({ status: "none" });
    expect(matchEnvironmentNode(KIOSK_RULES, saved, [])).toEqual({ status: "none" });
  });

  it("uses the declared thresholds over the defaults", () => {
    const changed = kioskNode("m", "button", "Pay now", 3, { attributes: { handle: "pay" } });
    expect(matchEnvironmentNode(KIOSK_RULES, saved, [changed]).status).toBe("matched");
    expect(matchEnvironmentNode(withThresholds({ sameNodeAt: 0.99 }), saved, [changed]).status).toBe("none");
  });
});
