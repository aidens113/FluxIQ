// How a saved target is found again when what it says changed: a read is not found
// by the words it reads, a state never tells a node apart, and everything else still does.

import { describe, expect, it } from "vitest";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { lockerEnvironment, lockerNode, lockers, lockerScreen } from "../../evidence/run-node/tests/parcel-lockers.ts";
import { environmentTargetRules, resolveEnvironmentSavedTargets } from "../index.ts";

const environment: Environment = lockerEnvironment;
const rules = environmentNodeRules(environment);
const { record } = lockers();

/** A panel of the same kind beside the status, so the kind alone names neither. */
const other = lockerNode("r-notice", { kind: "panel", label: "Doors close at ten", path: "screen/notice" });
const find = (action: string, parameters: JsonObject, view = lockerScreen()) => resolveEnvironmentSavedTargets(rules, action, environment.actions[action]!, view, parameters);

describe("a saved read", () => {
  it("finds its target though the words it reads are all others now", () => {
    const target = record(lockerScreen(), "r-status");
    const now = lockerScreen({ status: "Nothing to collect today", extra: [other] });
    expect(find("inspect", { target }, now)).toMatchObject({ ok: true, ref: "r-status" });
    // By its words the other action's target is another panel, or none.
    expect(find("totals", { target }, now).ok).toBe(false);
  });

  it("still refuses where nothing but those words would tell two apart", () => {
    const view = lockerScreen({ extra: [lockerNode("r-a", { kind: "lamp", label: "On" }), lockerNode("r-b", { kind: "lamp", label: "Off" })] });
    expect(find("inspect", { target: record(view, "r-a") }, view)).toMatchObject({ ok: false, code: "environment.target_ambiguous" });
  });

  it("is found by the environment's own rules where the action reads nothing it declares", () => {
    expect(environmentTargetRules(rules, environment.actions.press!)).toBe(rules);
    const own = environmentTargetRules(rules, environment.actions.inspect!);
    expect(own.identity.idFrom).toEqual(["kind"]);
    expect(Object.keys(own.attributes)).not.toContain("label");
    expect(environmentTargetRules(rules, environment.actions.inspect!)).toBe(own);
  });
});

describe("a control whose state changed", () => {
  it("is found by what does not change", () => {
    const target = record(lockerScreen({ chosen: false }), "r-express");
    expect(find("press", { target }, lockerScreen({ chosen: true }))).toMatchObject({ ok: true, ref: "r-express" });
  });
});
