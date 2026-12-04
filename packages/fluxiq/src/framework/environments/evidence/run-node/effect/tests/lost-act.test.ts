// What became of an act whose answer was lost: one that lasts is done only by a
// sign nothing else explains, and is otherwise not known, whatever else changed.

import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentActLanded, environmentLostActEffect, ENVIRONMENT_NO_SELF_CHANGES, type EnvironmentSelfChangeMask } from "../index.ts";
import { tickingLockers, tickingScreen } from "./ticking-lockers.ts";

function lost(ref: string, lasting: boolean, before: EnvironmentView, after: EnvironmentView | undefined, mask: EnvironmentSelfChangeMask = ENVIRONMENT_NO_SELF_CHANGES) {
  const kiosk = tickingLockers();
  kiosk.idle(before);
  return environmentLostActEffect({ rules: kiosk.rules, mask, before, after, targets: kiosk.act([ref]).targets, lasting });
}

function ticks(ref: string, name: string): EnvironmentSelfChangeMask {
  return { attributes: new Map([[ref, new Set([name])]]), children: new Set(), context: new Set() };
}

function edited(view: EnvironmentView, ref: string, change: (node: EnvironmentNode) => EnvironmentNode | undefined): EnvironmentView {
  return { ...view, nodes: view.nodes.flatMap((node) => (node.ref === ref ? change(node) ?? [] : [node])) };
}

function relabelled(view: EnvironmentView, attributes: EnvironmentNode["attributes"]): EnvironmentView {
  return edited(view, "r-express", (node) => ({ ...node, attributes: { ...node.attributes, ...attributes } }));
}

describe("a lasting act whose answer was lost", () => {
  const before = tickingScreen({ chosen: false });
  const chosen = tickingScreen({ chosen: true });

  it("has landed where its node now stands chosen and nothing else is otherwise", () => {
    expect(lost("r-express", true, before, chosen)).toBe("landed");
    expect(lost("r-express", true, before, tickingScreen({ chosen: true, seconds: 41 }), ticks("r-clock", "label"))).toBe("landed");
  });

  it.each<[string, EnvironmentView]>([
    ["the screen is another one", tickingScreen({ screen: "vault" })],
    ["its node stands chosen on another screen", tickingScreen({ chosen: true, screen: "sign in" })],
    ["a fact of the whole screen came", { ...tickingScreen(), context: { screen: "main", session: "expired" } }],
    ["its node is gone", edited(tickingScreen(), "r-express", () => undefined)],
    ["its node reads otherwise", relabelled(tickingScreen(), { label: "Express sent" })],
    ["its node stands chosen and reads otherwise", relabelled(chosen, { label: "Sign in for Express" })],
    ["another node stands under its ref", relabelled(chosen, { slot: "other" })],
    ["its node stands chosen and something else changed too", tickingScreen({ chosen: true, held: 9 })],
    ["something else changed", tickingScreen({ held: 9 })],
    ["nothing changed", tickingScreen()],
    ["the client is still at work", { ...chosen, settled: false }]
  ])("is not known where %s", (_name, after) => {
    expect(lost("r-express", true, before, after)).toBe("unknown");
  });

  it("is not known where its node no longer stands chosen, keeps that secret, or changes it by itself", () => {
    expect(lost("r-express", true, chosen, before)).toBe("unknown");
    const secret = (view: EnvironmentView) => edited(view, "r-express", (node) => ({ ...node, secret: ["chosen"] }));
    expect(lost("r-express", true, secret(before), secret(chosen))).toBe("unknown");
    expect(lost("r-express", true, before, chosen, ticks("r-express", "chosen"))).toBe("unknown");
  });

  it("is not known with no view since", () => {
    expect(lost("r-express", true, before, undefined)).toBe("unknown");
  });

  it("is looked at until its sign shows", async () => {
    const kiosk = tickingLockers();
    kiosk.idle(before);
    const act = kiosk.act(["r-express"], undefined, { lasting: true });
    kiosk.idle(tickingScreen({ chosen: false }));
    setTimeout(() => kiosk.client.sendView(tickingScreen({ chosen: true })), 30);
    expect(await environmentActLanded(kiosk, act)).toBe("landed");
  });
});

describe("an act that does not last, whose answer was lost", () => {
  it("has landed where anything changed, and has not where nothing did", () => {
    expect(lost("r-release", false, tickingScreen(), tickingScreen({ held: 3 }))).toBe("landed");
    expect(lost("r-release", false, tickingScreen(), tickingScreen({ screen: "vault" }))).toBe("landed");
    expect(lost("r-release", false, tickingScreen(), tickingScreen())).toBe("not_landed");
    expect(lost("r-release", false, tickingScreen(), tickingScreen({ held: 3, settled: false }))).toBe("unknown");
  });

  it("is not known where only what changes by itself did, wherever it stands", () => {
    expect(lost("r-release", false, tickingScreen(), tickingScreen({ seconds: 41 }), ticks("r-clock", "label"))).toBe("unknown");
    expect(lost("r-release", false, tickingScreen(), tickingScreen({ seconds: 41, held: 3 }), ticks("r-clock", "label"))).toBe("landed");
    expect(lost("r-release", false, tickingScreen(), tickingScreen(), ticks("r-clock", "label"))).toBe("not_landed");
  });

  it("is not known where nothing changed and its node changes by itself", () => {
    expect(lost("r-vote", false, tickingScreen(), tickingScreen(), ticks("r-vote", "label"))).toBe("unknown");
    expect(lost("r-vote", false, tickingScreen(), tickingScreen({ votes: 13 }), ticks("r-vote", "label"))).toBe("landed");
  });
});
