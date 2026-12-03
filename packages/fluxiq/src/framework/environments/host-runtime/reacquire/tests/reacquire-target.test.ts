import { describe, expect, it } from "vitest";
import { defineEnvironment, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioTargetReacquireRequest } from "../../../../../runtime/automation-host/contracts/index.ts";
import { environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentNames } from "../../../names/index.ts";
import { kioskEnvironment } from "../../../tests/made-up-environment.ts";
import { reacquireEnvironmentTarget } from "../index.ts";

const context = { environment: kioskEnvironment, rules: environmentNodeRules(kioskEnvironment), names: environmentNames(kioskEnvironment) };
const row = (text: string, over: EnvironmentNodeAttributeMap = {}): JsonValue => ({ attributes: { role: "row", text, path: "screen/tickets/0", ...over } } as JsonValue);
const failure: AutomationStudioTargetReacquireRequest["failure"] = { category: "target_not_found", code: "environment.target_not_found", retryable: true, stage: "target_resolution", effect: "unacted" };
const ask = (stale: JsonValue, candidates: readonly JsonValue[], over: Partial<AutomationStudioTargetReacquireRequest> = {}, within = context) => reacquireEnvironmentTarget(within, {
  node: { id: "tap", definitionId: "kiosk.tap" }, source: { id: "read", definitionId: "kiosk.read" }, lineage: { kind: "row", sourceNodeId: "read", outputKey: "records", loopNodeId: "each" }, stale, candidates, failure, ...over
});

describe("finding a stale item again among what its source read afresh", () => {
  it("finds it after it moved, by what it is and never by where it was", () => {
    const moved = row("Night ferry", { path: "screen/tickets/7", area: { x: 5, y: 900, width: 10, height: 10 } });
    const inItsPlace = row("Harbour tour", { path: "screen/tickets/1" });
    expect(ask(row("Night ferry", { path: "screen/tickets/1" }), [inItsPlace, moved])).toEqual({ outcome: "found", value: moved });
  });

  it("reports it gone when every item read is another one, however alike", () => {
    expect(ask(row("Night ferry"), [row("Harbour tour"), row("Island day pass")])).toEqual({ outcome: "gone" });
  });

  it("answers neither for a text only partly the same, and picks none of two that are the same", () => {
    expect(ask(row("Night ferry"), [row("Night ferry (2 left)")])).toEqual({ outcome: "unmatched", reason: "ambiguous" });
    expect(ask(row("Night ferry"), [row("Night ferry", { path: "a" }), row("Night ferry", { path: "b" })])).toEqual({ outcome: "unmatched", reason: "ambiguous" });
    expect(ask(row("Night ferry"), [])).toEqual({ outcome: "unmatched", reason: "ambiguous" });
  });

  it("takes an exact identifier that differs as another item, and one that is missing as unknown", () => {
    const stale = row("Open", { handle: "ticket-9" });
    expect(ask(stale, [row("Open", { handle: "ticket-8" })])).toEqual({ outcome: "gone" });
    expect(ask(stale, [row("Open")])).toEqual({ outcome: "unmatched", reason: "ambiguous" });
    expect(ask(stale, [row("Open", { handle: "ticket-8" }), row("Open", { handle: "ticket-9" })])).toMatchObject({ outcome: "found" });
  });

  it("does not answer for an item told only by its kind", () => {
    expect(ask({ attributes: { role: "row", path: "screen/tickets/0" } }, [row("Night ferry")])).toEqual({ outcome: "unmatched", reason: "unidentifiable" });
    expect(ask("Night ferry", ["Night ferry"])).toEqual({ outcome: "unmatched", reason: "unidentifiable" });
  });

  it("tells rows whose controls all read the same by the rest of the row", () => {
    const open = (title: string, at: number): JsonValue => ({ title, control: { rowNode: row("Open", { path: `list/${at}` }) } } as JsonValue);
    expect(ask(open("Night ferry", 1), [open("Harbour tour", 1), open("Night ferry", 4)])).toEqual({ outcome: "found", value: open("Night ferry", 4) });
    expect(ask(open("Night ferry", 1), [open("Harbour tour", 1)])).toEqual({ outcome: "gone" });
  });

  it("tells rows with no node by their texts, and never by a number", () => {
    const plain = (title: string, pier: string, left: number): JsonValue => ({ title, pier, left });
    expect(ask(plain("Night ferry", "North", 3), [plain("Harbour tour", "South", 3), plain("Night ferry", "North", 1)])).toEqual({ outcome: "found", value: plain("Night ferry", "North", 1) });
    expect(ask(plain("Night ferry", "North", 3), [plain("Harbour tour", "South", 3)])).toEqual({ outcome: "gone" });
    expect(ask(plain("Night ferry", "North", 3), [plain("Night ferry", "South", 3)]), "one text of two").toEqual({ outcome: "unmatched", reason: "ambiguous" });
  });

  it("finds nothing for a step whose last attempt may have acted", () => {
    expect(ask(row("Night ferry"), [row("Night ferry")], { failure: { ...failure, effect: "ambiguous" } })).toEqual({ outcome: "unmatched", reason: "ambiguous" });
  });

  it("finds nothing that acting on would do more lastingly, on attributes identity does not compare", () => {
    const strict = defineEnvironment({ ...kioskEnvironment, lastingAct: (call) => (call.nodes.target?.armed === true ? "send" : undefined) });
    const within = { environment: strict, rules: environmentNodeRules(strict), names: environmentNames(strict) };
    expect(ask(row("Night ferry"), [row("Night ferry", { armed: true })], {}, within)).toEqual({ outcome: "unmatched", reason: "ambiguous" });
    expect(ask(row("Night ferry", { armed: true }), [row("Night ferry")], {}, within)).toMatchObject({ outcome: "found" });
    const throwing = defineEnvironment({ ...kioskEnvironment, lastingAct: () => { throw new Error("unreadable"); } });
    expect(ask(row("Night ferry"), [row("Night ferry")], {}, { environment: throwing, rules: environmentNodeRules(throwing), names: environmentNames(throwing) })).toEqual({ outcome: "unmatched", reason: "ambiguous" });
  });
});
