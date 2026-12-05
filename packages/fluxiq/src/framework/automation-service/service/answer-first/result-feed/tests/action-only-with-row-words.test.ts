// A task that acts on "records" and asks for none may declare itself action-only (t1144, WE-5). Core used to read the words
// "records", "rows" and "columns" out of the person's sentence and refuse that declaration with "An explicit records/data-output
// requirement cannot be replaced by action-only N/A", so a task about an environment's own records could not say so. Whether a
// task asks for data is its declaration (`core.set_result_processing`) and its outputs (`requiresDataOutput`), never its words.
import { expect, it } from "vitest";
import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstTaskProcessing } from "../../result-processing/index.ts";
import { automationStudioAnswerFirstResultFeed } from "../index.ts";

const GOAL = "Pause every one of the records that owes at least 5, and some records are entered on two rows; pause each of those rows. There are no columns to give back.";
const feed = (requiresDataOutput?: true) => automationStudioAnswerFirstResultFeed({
  instructionText: GOAL,
  readRowsKey: "read.extracted",
  processing: automationStudioAnswerFirstTaskProcessing({ instructionText: GOAL, declared: {}, kept: undefined, legacy: false })!,
  ...(requiresDataOutput ? { requiresDataOutput } : {})
});

it("accepts an action-only declaration for a goal that uses the words of rows", () => {
  expect(feed().amendProcessing(null, "The task pauses records and asks for no data back.")).toEqual({ ok: true, changed: true });
});

it("still refuses it where the task's outputs declare rows", () => {
  expect(feed(true).amendProcessing(null, "The task pauses records.")).toMatchObject({ ok: false, reason: expect.stringContaining("action-only N/A") });
});

it("clears stale missing-declaration readiness immediately when process: null is declared after a lookup step read rows", () => {
  const f = feed();
  const value = { node: "commands.find", parameters: { read: { fields: { code: ".code" } } } };
  const schema: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: [{ id: "code", label: "Code", valueType: "string" }] };
  const rows = [{ code: "E-7702" }];
  f.expect({ kind: "add", position: 1, intermediate: false });
  f.called({ callId: "find", toolId: "core.run_node", value }, { kind: "llm_evidence_tool_execution", effectApplied: false, evidence: { read: { extracted: rows, listKey: "commands.find" } } }, { rows, schema, datasetId: "read.find", invalidCount: 0, truncated: false });
  f.draft([{ id: "find", callId: "find", position: 1, iteration: 1, disposition: "kept", proposes: true, effect: "observe", input: value, toolId: "core.run_node", actionId: "commands.find" } as AutomationStudioFlowDraftStep]);
  expect(f.rows()).toBeDefined();
  expect(f.readiness()).toMatchObject({ state: "missing-evidence", code: "answer_first.processing_declaration_missing" });

  expect(f.amendProcessing(null, "Action-only lookup and command execution; no data output required.")).toEqual({ ok: true, changed: true });
  expect(f.readiness()).toEqual({ state: "not-applicable" });
});
