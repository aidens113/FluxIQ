import { describe, expect, it } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { deepEnvironmentView } from "../../../../../runtime/environment-nodes/tests/deep-view.ts";
import { automationStudioReadRouteSignature } from "../../../../../runtime/automation-host/route-state/index.ts";
import { kioskEnvironment, kioskNode, paymentScreen, receiptScreen } from "../../../tests/made-up-environment.ts";
import { compareEnvironmentRouteSignatures, environmentRouteEffectHolds, environmentRouteEffectReached, environmentRouteEffectSeen, environmentRouteSignature, environmentRouteState, environmentRouteStatePaths, signEnvironmentRouteEffect } from "../index.ts";

const rules = environmentNodeRules(kioskEnvironment);
const state = (view: EnvironmentView) => environmentRouteState(rules, view);
const sign = (view: EnvironmentView) => environmentRouteSignature(state(view));
const same = (left: EnvironmentView, right: EnvironmentView) => compareEnvironmentRouteSignatures(sign(left), sign(right));
const screen = (texts: readonly string[], context?: Record<string, string>): EnvironmentView => ({ settled: true, nodes: texts.map((text, at) => kioskNode(`r-${at}`, { role: "button", text }, ["tap"])), ...(context === undefined ? {} : { context }) });

describe("an environment's route state", () => {
  it("names what the view offers by its shown identifying attributes, and says nothing else of it", () => {
    expect(state(paymentScreen())).toEqual({ view: { controls: "field Amount | field PIN | button Pay | button Send | list Tickets | row Harbour tour | row Night ferry | row Island day pass" } });
  });

  it("holds no hidden attribute, ref, secret value, hidden node or value shaped like a secret", () => {
    const view: EnvironmentView = {
      settled: true,
      context: { place: "Platform 4", key: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" },
      nodes: [
        kioskNode("ref-1", { role: "button", text: "Open", handle: "HIDDENHANDLE", path: "a/HIDDENPATH", pin: "HIDDENPIN", value: "TYPEDVALUE" }, ["tap"]),
        kioskNode("ref-2", { role: "field", text: "SECRETTEXT" }, ["type"], { secret: ["text"] }),
        { ...kioskNode("ref-3", { role: "button", text: "BEHIND" }, ["tap"]), hidden: true }
      ]
    };
    const written = JSON.stringify(state(view));
    for (const never of ["HIDDENHANDLE", "HIDDENPATH", "HIDDENPIN", "TYPEDVALUE", "SECRETTEXT", "BEHIND", "ref-1", "sk-ant"]) expect(written).not.toContain(never);
    expect(state(view)).toMatchObject({ view: { context: { place: "Platform 4" }, controls: "button Open | field" } });
  });

  it("names what a view nested ten thousand deep offers, in the order it shows it", () => {
    const read = state(deepEnvironmentView(10_000, (level) => ({ ref: `r-${level}`, attributes: { role: "button", text: `Level ${level}` }, ...(level % 5_000 === 0 || level === 9_999 ? { actions: ["tap"] } : {}) })));
    expect(read).toEqual({ view: { controls: "button Level 0 | button Level 5000 | button Level 9999" } });
  });

  it("leaves out what the view does not say", () => {
    expect(state({ settled: true, nodes: [] })).toEqual({ view: {} });
    expect(environmentRouteStatePaths(kioskEnvironment).map((entry) => entry.path)).toEqual(["state.view.controls", "state.view.context"]);
  });
});

describe("a route signature", () => {
  it("is one Core stores, and holds no text of the view", () => {
    const signature = sign(screen(Array.from({ length: 500 }, (_, at) => `Ticket ${at}`), Object.fromEntries(Array.from({ length: 60 }, (_, at) => [`fact ${at}`, `value ${at}`]))));
    expect(automationStudioReadRouteSignature(signature).ok).toBe(true);
    expect(JSON.stringify(signature)).not.toContain("icket");
  });

  it("is the same across what does not say where the run stands: place on screen, typed values, refs, order", () => {
    const before = paymentScreen();
    const after = paymentScreen({ payAt: { x: 300, y: 5 }, payRef: "r-other", payPath: "elsewhere/pay", payFirst: false });
    after.nodes[1] = { ...after.nodes[1]!, attributes: { ...after.nodes[1]!.attributes, value: "99.00" } };
    expect(sign(after)).toEqual(sign(before));
    expect(same(before, after)).toEqual({ matches: true, closeness: 1 });
  });

  it("still matches when a list's items changed, and never matches another screen", () => {
    const fewer = paymentScreen();
    fewer.nodes[4] = { ...fewer.nodes[4]!, children: [fewer.nodes[4]!.children![0]!] };
    expect(same(paymentScreen(), fewer)).toEqual({ matches: true, closeness: 0.75 });
    expect(same(paymentScreen(), receiptScreen())).toEqual({ matches: false, closeness: 0 });
  });

  it("holds one kind of place apart from another by its context, and two of one kind together", () => {
    const controls = ["Buy", "Back"];
    expect(same(screen(controls, { stands: "ticket/12" }), screen(controls, { stands: "ticket/98" })).matches).toBe(true);
    expect(same(screen(controls, { stands: "ticket/12" }), screen(controls, { stands: "account" })).matches).toBe(false);
    expect(same(screen(controls, { stands: "ticket/12" }), screen(controls)).matches).toBe(false);
  });

  it("matches nothing when there is nothing to tell a place by, or the signature is not one", () => {
    expect(same({ settled: true, nodes: [] }, { settled: true, nodes: [] }).matches).toBe(false);
    expect(compareEnvironmentRouteSignatures({ v: "other.v1" }, sign(paymentScreen()))).toEqual({ matches: false, closeness: 0 });
  });
});

describe("a step's recorded effect", () => {
  const effect = signEnvironmentRouteEffect(state(paymentScreen()), state(receiptScreen()));

  it("holds on a view that shows what the step brought, and on no other", () => {
    expect(environmentRouteEffectHolds(effect, state(receiptScreen()))).toBe(true);
    expect(environmentRouteEffectHolds(effect, state(paymentScreen()))).toBe(false);
  });

  it("never holds when the step brought nothing, or is not an effect", () => {
    const nothing = signEnvironmentRouteEffect(state(paymentScreen()), state(paymentScreen()));
    expect(environmentRouteEffectHolds(nothing, state(paymentScreen()))).toBe(false);
    expect(environmentRouteEffectHolds({ v: "other", added: ["x"], removed: [] }, state(paymentScreen()))).toBe(false);
  });

  it("is not seen only on strong evidence: three controls brought and none of them there", () => {
    const opened = signEnvironmentRouteEffect(state(screen(["Add"])), state(screen(["Add", "View cart", "Continue", "Close"])));
    expect(environmentRouteEffectSeen(opened, state(screen(["Add"])))).toBe("not_seen");
    expect(environmentRouteEffectSeen(opened, state(screen(["Add", "Close"])))).toBe("unknown");
    expect(environmentRouteEffectSeen(opened, state(screen(["Add", "View cart", "Continue", "Close"])))).toBe("seen");
    expect(environmentRouteEffectSeen(effect, state(paymentScreen())), "one control brought says too little").toBe("unknown");
  });

  it("is unknown, never unseen, when the view left where the step started without arriving", () => {
    const moved = signEnvironmentRouteEffect(state(screen(["Search"], { stands: "home" })), state(screen(["One", "Two", "Three"], { stands: "results" })));
    expect(environmentRouteEffectSeen(moved, state(screen(["Wait"], { stands: "queue" })))).toBe("unknown");
    expect(environmentRouteEffectSeen(moved, state(screen(["Search"], { stands: "home" })))).toBe("not_seen");
  });

  it("owes its place only when it moved to one, and is never taken to be reached by guess", () => {
    const moved = signEnvironmentRouteEffect(state(screen(["Cart"], { stands: "home" })), state(screen(["Pay"], { stands: "cart" })));
    expect(environmentRouteEffectReached(effect, state(paymentScreen()))).toBe("stays");
    expect(environmentRouteEffectReached(moved, state(screen(["Pay"], { stands: "cart" })))).toBe("already_there");
    expect(environmentRouteEffectReached(moved, state(screen(["Cart"], { stands: "home" })))).toBe("unreached");
    expect(environmentRouteEffectReached({ v: "other" }, state(paymentScreen()))).toBe("unreached");
  });
});
