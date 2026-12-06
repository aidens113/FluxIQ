import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_FLOW_DRAFT_RESULT_KEY } from "../../../../flow-authoring/draft/index.ts";
import { MODEL_VIEW_PREVIEW_LEFT_OUT, MODEL_VIEW_PREVIEW_ROWS } from "../../../../model-presentation/index.ts";
import { automationStudioLlmSetResultProcessing, automationStudioLlmSetResultProcessingTool, AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID } from "../index.ts";

const SCHEMA: AutomationStudioRecordSchema = {
  schemaVersion: "0.1",
  fields: [
    { id: "title", label: "Title", valueType: "string" },
    { id: "price", label: "Price", valueType: "string" },
    { id: "badge", label: "Badge", valueType: "string" }
  ]
};
const ROWS: JsonObject[] = [
  { title: "Lamp", price: "$30", badge: "Featured" },
  { title: "Desk", price: "$120" },
  { title: "Chair", price: "$45" },
  { title: "Desk", price: "$120" }
];
const rowsOf = () => ({ datasetId: "result", schema: SCHEMA, rows: ROWS });

describe("core.set_result_processing", () => {
  it("is an observation with a description within Core's bound, naming no page step", () => {
    const tool = automationStudioLlmSetResultProcessingTool();
    expect(tool.toolId).toBe(AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID);
    expect(tool.effect).toBe("observe");
    expect(tool.description.length).toBeLessThanOrEqual(2_000);
    // The automatic data stage (t984) words it as applying with no model call, page change or step.
    expect(tool.description).toMatch(/without a processing model call, view change or step/u);
    expect(tool.description).toMatch(/Rows a later step acts on are still narrowed by that read's where\./u);
  });

  it("holds the declaration and answers the rows it keeps, what it left out, and every kept row", () => {
    const call = automationStudioLlmSetResultProcessing({
      value: { process: { where: [{ field: "badge", is: "absent" }], sort: [{ field: "price", order: "asc" }], columns: ["title", "price"] } },
      held: undefined,
      rowsOf
    });
    expect(call.held).toEqual({ [AUTOMATION_STUDIO_FLOW_DRAFT_RESULT_KEY]: { where: [{ field: "badge", is: "absent" }], sort: [{ field: "price", order: "asc" }], columns: ["title", "price"] } });
    expect(call.answer.effectApplied).toBe(false);
    expect(call.answer.evidence).toMatchObject({
      ok: true,
      read: 4,
      leftOut: 1,
      repeats: 1,
      kept: 2,
      conditions: [{ condition: "badge is absent", leftOut: 1, leftOutOnlyByThis: ["Lamp"] }],
      rows: [{ title: "Chair", price: "$45" }, { title: "Desk", price: "$120" }]
    });
  });

  it("changes it at any later call, and clears it", () => {
    const first = automationStudioLlmSetResultProcessing({ value: { process: { limit: 1 } }, held: undefined, rowsOf });
    const second = automationStudioLlmSetResultProcessing({ value: { process: { limit: 2 } }, held: first.held, rowsOf });
    expect(second.held).toEqual({ result: { limit: 2 } });
    const cleared = automationStudioLlmSetResultProcessing({ value: { clear: true }, held: second.held, rowsOf });
    expect(cleared.held).toEqual({});
    expect(cleared.answer.evidence).toMatchObject({ ok: true, cleared: true });
  });

  it("refuses a declaration the rows' schema does not take, keeping what was held", () => {
    const held = { result: { limit: 1 } };
    const call = automationStudioLlmSetResultProcessing({ value: { process: { where: [{ field: "colour", is: "present" }] } }, held, rowsOf });
    expect(call.held).toBe(held);
    expect(call.answer.evidence).toMatchObject({ ok: false, code: "result_processing.invalid", issues: ["record_output.process_unknown_field"] });
    expect((call.answer.evidence as JsonObject).said).toMatch(/title, price, badge/u);
    expect(automationStudioLlmSetResultProcessing({ value: {}, held, rowsOf }).answer.evidence).toMatchObject({ ok: false, code: "result_processing.missing" });
  });

  it("holds a declaration made before any row is read, under the list it names", () => {
    const call = automationStudioLlmSetResultProcessing({ value: { process: { limit: 3 }, dataset: "people" }, held: undefined, rowsOf: () => undefined });
    expect(call.held).toEqual({ people: { limit: 3 } });
    expect(call.answer.evidence).toMatchObject({ ok: true, held: true, dataset: "people" });
  });

  it("shows a compact preview with columnTypes, small row and leftOutOnlyByThis samples, boolean equals, and complete-coverage note", () => {
    const boolSchema: AutomationStudioRecordSchema = {
      schemaVersion: "0.1",
      fields: [
        { id: "account", label: "Account", valueType: "string" },
        { id: "owing", label: "Owing", valueType: "number" },
        { id: "paused", label: "Paused", valueType: "boolean" }
      ]
    };
    const manyRows: JsonObject[] = [
      ...Array.from({ length: 30 }, (_, index) => ({ account: `Keep ${index}`, owing: 10 + index, paused: false })),
      ...Array.from({ length: 20 }, (_, index) => ({ account: `Paused ${index}`, owing: 50 + index, paused: true }))
    ];
    const call = automationStudioLlmSetResultProcessing({
      value: { process: { where: [{ field: "paused", equals: false }], columns: ["account", "owing", "paused"] } },
      held: undefined,
      rowsOf: () => ({ datasetId: "result", schema: boolSchema, rows: manyRows, completeCoverage: true })
    });
    const evidence = call.answer.evidence as JsonObject & {
      rows: JsonObject[];
      conditions: Array<{ leftOut: number; leftOutOnlyByThis: string[]; leftOutOnlyByThisNotShown?: number }>;
    };
    expect(evidence.ok).toBe(true);
    expect(evidence.read).toBe(50);
    expect(evidence.kept).toBe(30);
    expect(evidence.leftOut).toBe(20);
    expect(evidence.shown).toBe(MODEL_VIEW_PREVIEW_ROWS);
    expect(evidence.rowsNotShown).toBe(30 - MODEL_VIEW_PREVIEW_ROWS);
    expect(evidence.rows).toHaveLength(MODEL_VIEW_PREVIEW_ROWS);
    expect(evidence.columnTypes).toEqual([
      { name: "account", label: "Account", type: "string" },
      { name: "owing", label: "Owing", type: "number" },
      { name: "paused", label: "Paused", type: "boolean" }
    ]);
    expect(evidence.conditions[0]).toMatchObject({
      leftOut: 20,
      leftOutOnlyByThisNotShown: 20 - MODEL_VIEW_PREVIEW_LEFT_OUT
    });
    expect(evidence.conditions[0]!.leftOutOnlyByThis).toHaveLength(MODEL_VIEW_PREVIEW_LEFT_OUT);
    expect(evidence.coverage).toEqual({ complete: true, allPartsCaptured: true });
    expect(String(evidence.note)).toContain("All source rows across all parts were captured (coverage.complete: true); no paging call is needed.");
  });

  it("allows columns to project derived columns declared in the same set_result_processing spec", () => {
    const scoreSchema: AutomationStudioRecordSchema = {
      schemaVersion: "0.1",
      fields: [
        { id: "title", label: "Title", valueType: "string" },
        { id: "raw_score_cell", label: "Score", valueType: "string" }
      ]
    };
    const scoreRows: JsonObject[] = [
      { title: "First item", raw_score_cell: "42 points" },
      { title: "Top item", raw_score_cell: "180 points" }
    ];
    const call = automationStudioLlmSetResultProcessing({
      value: {
        process: {
          derive: [{ id: "points_num", from: "raw_score_cell", as: "number" }],
          sort: [{ field: "points_num", order: "desc" }],
          columns: ["title", "points_num"]
        }
      },
      held: undefined,
      rowsOf: () => ({ datasetId: "scored", schema: scoreSchema, rows: scoreRows })
    });
    expect(call.answer.evidence).toMatchObject({
      ok: true,
      kept: 2,
      rows: [
        { title: "Top item", points_num: 180 },
        { title: "First item", points_num: 42 }
      ]
    });
    expect(call.held).toEqual({
      [AUTOMATION_STUDIO_FLOW_DRAFT_RESULT_KEY]: {
        derive: [{ id: "points_num", from: "raw_score_cell", as: "number" }],
        sort: [{ field: "points_num", order: "desc" }],
        columns: ["title", "points_num"]
      }
    });
  });
});
