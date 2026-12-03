// A row's own node: what a row of a read carries of it, which binding may name
// it, and how it is found again.

import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { environmentRowBinding, environmentRowNode, environmentRowNodeRecord, environmentSavedNode, environmentSavedParameters, resolveEnvironmentSavedTargets } from "../index.ts";
import { ticketKiosk, ticketKioskContext, ticketNode, ticketScreen } from "./ticket-kiosk.ts";

const { rules } = ticketKioskContext();
const rowNode = (title: string, at: number) => environmentRowNode(rules, ticketNode(title, at)) as unknown as JsonValue;

describe("a row node", () => {
  it("holds the node's attributes, never its ref and never a secret one", () => {
    const written = environmentRowNode(rules, { attributes: { role: "field", text: "PIN", pin: "4321" }, secret: ["pin"] });
    expect(written).toEqual({ rowNode: { attributes: { role: "field", text: "PIN" } } });
    expect(environmentRowNodeRecord(written)).toEqual({ attributes: { role: "field", text: "PIN" } });
  });

  it("keeps no attribute when what is secret cannot be read, and reads one name as one name", () => {
    expect(environmentRowNode(rules, { attributes: { text: "PIN", pin: "4321" }, secret: { pin: true } as unknown as string[] })).toEqual({ rowNode: { attributes: {} } });
    expect(environmentRowNode(rules, { attributes: { text: "PIN", pin: "4321" }, secret: "pin" as unknown as string[] })).toEqual({ rowNode: { attributes: { text: "PIN" } } });
  });

  it("is never read as the target a step was saved on, nor the other way round", () => {
    const record = environmentNodeIdentityRecord(rules, ticketNode("Ferry", 0));
    expect(environmentSavedNode(environmentRowNode(rules, ticketNode("Ferry", 0)))).toBeUndefined();
    expect(environmentRowNodeRecord(record)).toBeUndefined();
    expect(environmentRowNodeRecord({ rowNode: record, extra: 1 })).toBeUndefined();
    expect(environmentRowNodeRecord({ rowNode: { attributes: {}, ref: "r" } })).toBeUndefined();
  });
});

describe("the binding a node parameter may hold", () => {
  it("is a field of the row a repeat is on, as the Flow keeps one", () => {
    expect(environmentRowBinding({ $row: "control" })).toEqual({ $state: { path: "item.control" } });
    expect(environmentRowBinding({ $state: { path: "item.control" } })).toEqual({ $state: { path: "item.control" } });
  });

  it("is nothing else: not a fallback the model could write a node into, not another source, not a row node's inside", () => {
    const record = { attributes: { text: "Send" } };
    for (const value of [
      { $state: { path: "item.control", fallback: record } },
      { $input: "control", test: record },
      { $step: 1, output: "rows" },
      { $state: { path: "control", fallback: record } },
      { $state: { path: "item" } },
      { $state: { path: "item.control.rowNode" } },
      { $row: "rowNode" },
      { $row: "a.b" },
      { $row: "control", test: record },
      record, "n1234", 3, null
    ]) expect(environmentRowBinding(value as JsonValue)).toBeUndefined();
  });
});

describe("targets by path", () => {
  const compare = ticketKiosk.actions.compare;
  const ferry = ticketNode("Ferry", 0);
  const night = ticketNode("Night boat", 1);

  it("are saved as their identity records where they stand, and a raw node never is", () => {
    const params = { columns: [{ name: "price", node: "n1" }, { name: "time", node: "n2" }], next: { control: "n3" } };
    const saved = environmentSavedParameters(rules, compare, params, { "columns.0.node": ferry, "columns.1.node": night });
    expect(saved).toEqual({ columns: [{ name: "price", node: environmentNodeIdentityRecord(rules, ferry) }, { name: "time", node: environmentNodeIdentityRecord(rules, night) }], next: {} });
    expect(environmentSavedParameters(rules, compare, { columns: [{ name: "price", node: ferry as unknown as JsonValue }] }, {})).toEqual({ columns: [{ name: "price" }] });
  });

  it("are each found in the view, by path", () => {
    const saved = environmentSavedParameters(rules, compare, { columns: [{ name: "price", node: "n1" }], next: { control: "n3" } }, { "columns.0.node": night, "next.control": ferry });
    const found = resolveEnvironmentSavedTargets(rules, "compare", compare, ticketScreen(["Night boat", "Ferry"], (title) => `moved-${title}`), saved);
    expect(found).toMatchObject({ ok: true, ref: "moved-Night boat", parameters: { columns: [{ name: "price", node: "moved-Night boat" }], next: { control: "moved-Ferry" } } });
    expect(found.ok && Object.keys(found.nodes)).toEqual(["columns.0.node", "next.control"]);
  });

  it("are refused by path when one is missing or is a value above where the ids belong", () => {
    const gone = environmentSavedParameters(rules, compare, { columns: [{ name: "price", node: "n1" }] }, { "columns.0.node": { ref: "x", attributes: { role: "button", text: "Print", handle: "print" } } });
    expect(resolveEnvironmentSavedTargets(rules, "compare", compare, ticketScreen(["Ferry"]), gone)).toMatchObject({ ok: false, code: "environment.target_not_found", parameter: "columns.0.node" });
    expect(resolveEnvironmentSavedTargets(rules, "compare", compare, ticketScreen(["Ferry"]), { columns: "all" })).toMatchObject({ ok: false, code: "environment.target_unsaved", parameter: "columns" });
  });
});

describe("finding a row's node again", () => {
  const tap = ticketKiosk.actions.tap;
  const find = (titles: readonly string[], target: JsonValue) => resolveEnvironmentSavedTargets(rules, "tap", tap, ticketScreen(titles, (title) => `now-${title}`), { target });

  it("finds it by what it is wherever it moved", () => {
    expect(find(["Night boat", "Island pass", "Ferry"], rowNode("Ferry", 0))).toMatchObject({ ok: true, ref: "now-Ferry", parameters: { target: "now-Ferry" } });
  });

  it("says one that is gone is gone, where a step's own target would have taken the next most alike", () => {
    const likeness = { role: "row", text: "Night ferry to the far island 2", path: "screen/tickets/0" };
    const alike = { settled: true, nodes: [{ ref: "r-other", attributes: likeness, actions: ["tap"] }] };
    const gone = { attributes: { role: "row", text: "Night ferry to the far island 1", path: "screen/tickets/0" } };
    const refound = resolveEnvironmentSavedTargets(rules, "tap", tap, alike, { target: gone });
    expect(refound.ok).toBe(true);
    expect(resolveEnvironmentSavedTargets(rules, "tap", tap, alike, { target: { rowNode: gone } })).toMatchObject({ ok: false, code: "environment.target_not_found", parameter: "target" });
  });

  it("refuses two rows it cannot tell apart", () => {
    const twin = (ref: string) => ({ ref, attributes: { role: "row", text: "Ferry", path: "screen/tickets/0" }, actions: ["tap"] });
    const view = { settled: true, nodes: [twin("r-1"), twin("r-2")] };
    expect(resolveEnvironmentSavedTargets(rules, "tap", tap, view, { target: { rowNode: { attributes: { role: "row", text: "Ferry", path: "screen/tickets/0" } } } })).toMatchObject({ ok: false, code: "environment.target_ambiguous" });
  });
});
