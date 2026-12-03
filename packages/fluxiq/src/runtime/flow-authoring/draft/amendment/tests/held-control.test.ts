// Binding the control a step acted on, where the step holds it as what the host
// found: only to the row's own node, and never to a value the model could write
// a control into.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_FLOW_DRAFT_EDIT_SCHEMA, applyAutomationStudioFlowDraftAmendments, type AutomationStudioFlowDraftStep } from "../../index.ts";

const RECORD = { attributes: { role: "button", text: "Open" } };
const ROW = { $state: { path: "item.node" } };

function draftOf(shown: JsonObject, ran: JsonObject): AutomationStudioFlowDraftStep[] {
  return [
    { position: 1, id: "d1", iteration: 1, actionId: "node.list", input: { node: "node.list", parameters: {} }, effect: "observe", proposes: true, effectApplied: true, disposition: "kept" },
    { position: 2, id: "d2", iteration: 2, actionId: "node.act", input: { node: "node.act", parameters: structuredClone(shown) }, ranWith: { node: "node.act", parameters: structuredClone(ran) }, effect: "mutate", effectApplied: true, disposition: "kept", routing: { kind: "repeat", through: "d2", over: "d1" } }
  ];
}
const bind = (draft: AutomationStudioFlowDraftStep[], input: JsonObject) => applyAutomationStudioFlowDraftAmendments(draft, [{ step: 2, change: "bind", input }]);

describe("binding a control the step holds", () => {
  it("takes the row's own node, and keeps the run that worked", () => {
    for (const target of ["n1a2b", { handle: "n1a2b" }]) {
      const draft = draftOf({ target, note: "ok" }, { target: RECORD, note: "ok" });
      expect(bind(draft, { target: { $row: "node" } })).toEqual({ applied: 1, refused: [] });
      expect(draft[1]?.ranWith?.parameters).toEqual({ target: ROW, note: "ok" });
      expect(draft[1]?.input.parameters).toEqual({ target: ROW, note: "ok" });
      expect((draft[1]?.instance as JsonObject).parameters).toEqual({ target: RECORD, note: "ok" });
    }
  });

  it("is refused as the control anywhere else, changing nothing", () => {
    const draft = draftOf({ target: "n1a2b", note: "ok" }, { target: RECORD, note: "ok" });
    const before = structuredClone(draft);
    for (const input of [
      { target: { $input: "target", test: { attributes: { text: "Send" } } } },
      { target: { $input: "target" } },
      { target: { $step: 1, output: "records" } },
      { target: { attributes: { text: { $row: "title" } } } },
      { target: { attributes: { $input: "attributes", test: { text: "Send" } } } }
    ]) expect(bind(draft, input as JsonObject).refused).toEqual([{ step: 2, reason: "bind_new_key", parameter: "target", control: true, bindable: ["note"] }]);
    expect(draft).toEqual(before);
  });

  it("is refused with everything above it, whose controls could not be read", () => {
    const draft = draftOf({ columns: [{ name: "price", node: "n1a2b" }], next: { control: "n3c4d" } }, { columns: [{ name: "price", node: RECORD }], next: { control: RECORD } });
    for (const [parameter, form] of [["columns", { $row: "columns" }], ["columns", { $input: "c", test: [{ name: "price", node: RECORD }] }], ["next", { $row: "next" }]] as const) {
      expect(bind(draft, { [parameter]: form } as JsonObject).refused).toEqual([{ step: 2, reason: "bind_new_key", parameter, control: true, bindable: [] }]);
    }
    expect(bind(draft, { next: { control: { $row: "node" } } })).toEqual({ applied: 1, refused: [] });
  });

  it("is never traded for an input that holds a control the model wrote out", () => {
    const draft = draftOf({ target: "n1a2b" }, { target: RECORD });
    expect(bind(draft, { target: { $row: "node" } }).applied).toBe(1);
    expect(bind(draft, { target: { $input: "target", test: RECORD } }).refused).toEqual([{ step: 2, reason: "bind_malformed", parameter: "target" }]);
    expect(draft[1]?.ranWith?.parameters).toEqual({ target: ROW });
  });

  it("still lifts a value the model was shown as it ran, an object among them", () => {
    const draft = draftOf({ options: { limit: 5 }, target: { handle: "t9" } }, { options: { limit: 5 }, target: { handle: "t9" } });
    expect(bind(draft, { options: { $input: "options" } }).applied).toBe(1);
    expect(bind(draft, { target: { $input: "target" } }).applied).toBe(1);
  });

  it("says in the edit's own words when a control may be bound", () => {
    const properties = AUTOMATION_STUDIO_FLOW_DRAFT_EDIT_SCHEMA.properties as Record<string, { description: string }>;
    expect(properties.change!.description).toContain("a press's control or option is never bound, except to {\"$row\": <field>} where that field of the row is a node");
  });
});
