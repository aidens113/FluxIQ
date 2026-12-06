import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { automaticFeed } from "./automatic-support.ts";

const MAIN_SCHEMA: AutomationStudioRecordSchema = {
  schemaVersion: "0.1",
  fields: [
    { id: "id", label: "Id", valueType: "string" },
    { id: "title", label: "Title", valueType: "string" },
    { id: "price", label: "Price", valueType: "string" }
  ]
};

const MISMATCHED_SCHEMA: AutomationStudioRecordSchema = {
  schemaVersion: "0.1",
  fields: [
    { id: "banner", label: "Banner", valueType: "string" }
  ]
};

describe("incompatible pagination follow-up preservation", () => {
  it("preserves prior accumulated rows when a follow-up read has mismatched listKey and 0 matching columns", () => {
    const p = automaticFeed({ columns: ["title", "price"] });
    p.read("part-1", [{ id: "1", title: "Desk", price: "$90" }, { id: "2", title: "Chair", price: "$40" }], MAIN_SCHEMA, "part=1");
    p.read("part-2", [{ id: "3", title: "Lamp", price: "$25" }], MAIN_SCHEMA, "part=2");
    expect(p.feed.rows().rows.map((row) => row.title)).toEqual(["Desk", "Chair", "Lamp"]);
    expect(p.feed.readiness()).toEqual({ state: "ready" });

    const value = { node: "catalog.read_list", parameters: { target: "unrelated.panel", read: { fields: { banner: ".banner" } } } };
    const rows = [{ banner: "Promo" }];
    p.feed.expect({ kind: "add", position: 3, intermediate: false });
    p.feed.called(
      { callId: "read.other", toolId: "core.run_node", value },
      {
        kind: "llm_evidence_tool_execution",
        effectApplied: false,
        resultCode: "catalog.read_list.done",
        evidence: { read: { extracted: rows, listKey: "unrelated.panel", place: "part=3" } }
      },
      { datasetId: "read.other", rows, invalidCount: 0, truncated: false, schema: MISMATCHED_SCHEMA }
    );
    const s3: AutomationStudioFlowDraftStep = {
      id: "read.other",
      callId: "read.other",
      position: 3,
      iteration: 3,
      disposition: "kept",
      proposes: true,
      effect: "observe",
      input: value,
      toolId: "core.run_node",
      actionId: "catalog.read_list"
    };
    p.feed.draft([...p.steps, s3]);

    expect(p.feed.rows().totalRows).toBe(3);
    expect(p.feed.rows().rows.map((row) => row.title)).toEqual(["Desk", "Chair", "Lamp"]);
    expect(p.feed.readiness()).toEqual({ state: "ready" });
  });
});
