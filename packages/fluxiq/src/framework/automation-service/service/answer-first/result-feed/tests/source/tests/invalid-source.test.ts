import { expect, it } from "vitest";
import type { JsonObject } from "../../../../../../../../core/index.ts";
import { automationStudioDatasetCaptureData } from "../../../../../../../../engine/automation/records/source/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstTaskProcessing } from "../../../../result-processing/index.ts";
import { automationStudioAnswerFirstRestoreResult, automationStudioAnswerFirstResultFeed, readAutomationStudioAnswerFirstResultEvidence } from "../../../index.ts";
import { automaticFeed, REFERENCE, SCHEMA } from "../../automatic-support.ts";
import { reread } from "./source-validation-support.ts";

const schema = { ...SCHEMA, fields: SCHEMA.fields.map((field) => field.id === "promoted" ? { ...field, required: true } : field) };
const safe = { id: "a", title: "A", promoted: false };
const fixed = { id: "b", title: "B", promoted: false };

it("holds a valid subset when another original was schema-invalid, retaining exact source/count through checkpoint and reopen", () => {
  const p = automaticFeed({ where: [{ field: "promoted", equals: "false" }], columns: ["title"] });
  const step = p.read("original", [safe, { id: "b", title: "B" }], schema);
  expect(p.feed.rows()).toMatchObject({ rows: [], totalRows: 0 });
  expect(p.feed.rows().datasetId).toBeUndefined();
  expect(p.feed.readiness()).toMatchObject({ state: "missing-evidence", reason: expect.stringContaining("original rows rejected by schema") });
  const checkpoint = JSON.parse(JSON.stringify(p.feed.evidence()));
  expect(checkpoint.pages).toEqual([expect.objectContaining({ source: "original", invalidCount: 1, rows: [safe] })]);
  expect(readAutomationStudioAnswerFirstResultEvidence(checkpoint)).toEqual(checkpoint);
  const restored = automationStudioAnswerFirstRestoreResult({ evidence: checkpoint, steps: p.steps, batches: [], source: (id) => p.sources.get(id) });
  if (!restored.ok) throw new Error(restored.reason);
  const reopened = automationStudioAnswerFirstResultFeed({ instructionText: "List the matching records.", readRowsKey: "read.extracted", processing: p.processing, processingReferenceTimeMs: REFERENCE });
  reopened.restored(restored.entries);
  expect(reopened.readiness().state).toBe("missing-evidence");
  expect(reopened.evidence().pages[0]).toMatchObject({ invalidCount: 1, rows: [safe] });
  reread(reopened, step, "fixed", [safe, fixed], schema, "page=1");
  expect(reopened.readiness()).toEqual({ state: "ready" });
  expect(reopened.rows().rows).toEqual([safe, fixed]);
  expect(reopened.evidence().pages[0]).toMatchObject({ source: "fixed", invalidCount: 0, rows: [safe, fixed] });
});

it("does not let a new unrelated valid read clear an invalid-source requirement", () => {
  const p = automaticFeed({ columns: ["title"] });
  p.read("invalid", [safe, { title: "Rejected" }], schema);
  p.read("unrelated", [{ title: "Another collection" }], { schemaVersion: "0.1", fields: [{ id: "title", label: "Title", valueType: "string" }] });
  expect(p.feed.readiness()).toMatchObject({ state: "missing-evidence", reason: expect.stringContaining("invalid") });
  expect(p.feed.rows().datasetId).toBeUndefined();
  expect(p.feed.boundProcessing()).toBeUndefined();
});

it("does not reinterpret rejected originals as a legitimate minRows:0 empty source", () => {
  const p = automaticFeed({ minRows: 0, columns: ["title"] });
  p.read("rejected", [{ id: "b", title: "B" }], schema);
  expect(p.feed.readiness().state).toBe("missing-evidence");
  expect(p.feed.rows().datasetId).toBeUndefined();
  expect(p.feed.evidence().pages[0]).toMatchObject({ rows: [], kept: 0, invalidCount: 1 });
});

it("keeps absent legacy validation provenance unknown in automatic mode", () => {
  const p = automaticFeed({ columns: ["title"] });
  p.read("one", [safe]);
  const original = p.feed.evidence();
  const unknown = { ...original, pages: original.pages.map(({ invalidCount: _known, ...page }) => page) };
  const restored = automationStudioAnswerFirstRestoreResult({ evidence: unknown, steps: p.steps, batches: [], source: (id) => p.sources.get(id) });
  expect(restored.ok).toBe(false);
  if (restored.ok) throw new Error("Absent original validation must stay unavailable");
  const feed = automationStudioAnswerFirstResultFeed({ instructionText: "List the matching records.", readRowsKey: "read.extracted", processing: p.processing, processingReferenceTimeMs: REFERENCE });
  feed.restored(restored.entries);
  feed.sourceUnavailable(restored.reason, restored.evidence);
  expect(feed.readiness()).toMatchObject({ state: "missing-evidence", reason: expect.stringContaining("validation is unavailable") });
});

it("resolves an exact missingEvidence reference after its actual source is fully reread", () => {
  const p = automaticFeed({ columns: ["title"] });
  const step = p.read("one", [safe]);
  p.feed.sourceUnavailable("Missing exact source batch.", { ...p.feed.evidence(), missingEvidence: [{ datasetId: "read.one", batchKey: "read/one" }] });
  reread(p.feed, step, "replacement", [safe, fixed], SCHEMA, "page=1");
  expect(p.feed.readiness()).toEqual({ state: "ready" });
  expect(p.feed.evidence().missingEvidence).toBeUndefined();
});

it("applies the same source-invalid readiness to saved replay batches and clears only the actually repaired page", () => {
  const p = automaticFeed({ where: [{ field: "promoted", equals: "false" }], columns: ["title"] });
  const step = p.read("setup", [safe], schema);
  const replay = automationStudioAnswerFirstResultFeed({ instructionText: "List the matching records.", readRowsKey: "read.extracted", processing: p.processing, processingReferenceTimeMs: REFERENCE });
  const batch = { nodeId: "reader", attemptId: "capture", batchKey: "recorded", datasetId: "answer", writeMode: "append" as const, schema, rows: [safe], invalidCount: 1, truncated: false, place: "page=1", listKey: "fixture.records" };
  replay.batches([{ step, batch }]);
  replay.draft(p.steps);
  expect(replay.readiness().state).toBe("missing-evidence");
  expect(replay.evidence().pages[0]).toMatchObject({ source: "recorded", invalidCount: 1, rows: [safe] });
  replay.batches([{ step, batch: { ...batch, rows: [safe, fixed], invalidCount: 0 } }]);
  expect(replay.readiness()).toEqual({ state: "ready" });
  expect(replay.rows().rows).toEqual([safe, fixed]);
});

it("ignores incomplete source coverage on superseded working reads when core.set_result_processing runs", () => {
  const instructionText = "List the matching records.";
  const processing = automationStudioAnswerFirstTaskProcessing({ instructionText, declared: {}, kept: undefined, legacy: false })!;
  const feed = automationStudioAnswerFirstResultFeed({ instructionText, readRowsKey: "read.extracted", processing, processingReferenceTimeMs: REFERENCE });
  const steps: AutomationStudioFlowDraftStep[] = [];
  const dirtyRow = { id: "d1", title: "Overlay Row", price: "$5", promoted: false, date: "2030-01-09" };
  const cleanOne = { id: "c1", title: "Clean One", price: "$10", promoted: false, date: "2030-01-09" };
  const cleanTwo = { id: "c2", title: "Clean Two", price: "$12", promoted: false, date: "2030-01-09" };

  const dirtyInput: JsonObject = { node: "fixture.read_dirty", parameters: { read: { fields: { id: ".id", title: ".title", price: ".price", promoted: ".promoted", date: ".date" } }, recordOutput: { datasetId: "dirty_records" } } };
  const dirtyStep: AutomationStudioFlowDraftStep = { id: "step4.read_results_page1", callId: "step4", position: 1, iteration: 1, disposition: "kept", proposes: true, effect: "observe", input: dirtyInput, toolId: "core.run_node", actionId: "fixture.read_dirty" };
  steps.push(dirtyStep);
  const dirtySchema = { ...SCHEMA, fields: SCHEMA.fields.filter((field) => field.handling !== "exclude") };
  const incompleteAnswer = automationStudioDatasetCaptureData.attach(
    { kind: "llm_evidence_tool_execution" as const, effectApplied: false, evidence: { read: { extracted: [dirtyRow], listKey: "dirty.list", place: "page=1" } } },
    { records: [dirtyRow], recordsCapture: { version: 1, captureId: "cap_dirty", datasetId: "read.step4" }, datasetCaptures: [{ version: 1, captureId: "cap_dirty", datasetId: "read.step4", state: "incomplete", recordCount: 1, byteCount: 32, chunkCount: 1, exclusions: { count: 0, reasons: ["covered_by_overlay"] }, issues: ["covered_by_overlay"], digest: "a".repeat(64) }], sourceState: "incomplete" },
    {},
    "read"
  );
  feed.expect({ kind: "add", position: dirtyStep.position, intermediate: false });
  feed.called({ callId: "step4", toolId: "core.run_node", value: dirtyInput }, incompleteAnswer, { rows: [dirtyRow], schema: dirtySchema, datasetId: "read.step4", invalidCount: 0, truncated: false });
  feed.draft(steps);
  // Latches the incomplete source state while dirtyStep is active.
  expect(feed.rows().totalRows).toBe(0);
  expect(feed.readiness()).toMatchObject({ state: "missing-evidence", code: "answer_first.processing_source_missing" });

  const pushClean = (id: string, callId: string, row: typeof cleanOne, place: string) => {
    const input: JsonObject = { node: "fixture.read_clean", parameters: { read: { fields: { id: ".id", title: ".title", price: ".price", promoted: ".promoted", date: ".date" } }, recordOutput: { datasetId: "clean_records", writeMode: "append" } } };
    const step: AutomationStudioFlowDraftStep = { id, callId, position: steps.length + 1, iteration: steps.length + 1, disposition: "kept", proposes: true, effect: "observe", input, toolId: "core.run_node", actionId: "fixture.read_clean" };
    steps.push(step);
    const completeAnswer = automationStudioDatasetCaptureData.attach(
      { kind: "llm_evidence_tool_execution" as const, effectApplied: false, evidence: { read: { extracted: [row], listKey: "clean.list", place } } },
      { records: [row], recordsCapture: { version: 1, captureId: `cap_${callId}`, datasetId: `read.${callId}` }, datasetCaptures: [{ version: 1, captureId: `cap_${callId}`, datasetId: `read.${callId}`, state: "complete", recordCount: 1, byteCount: 32, chunkCount: 1, exclusions: { count: 0, reasons: [] }, issues: [], digest: "b".repeat(64) }], sourceState: "complete" },
      {},
      "read"
    );
    feed.expect({ kind: "add", position: step.position, intermediate: false });
    feed.called({ callId, toolId: "core.run_node", value: input }, completeAnswer, { rows: [row], schema: dirtySchema, datasetId: `read.${callId}`, invalidCount: 0, truncated: false });
    feed.draft(steps);
  };

  pushClean("step19", "step19", cleanOne, "page=1");
  pushClean("step27", "step27", cleanTwo, "page=2");

  // Dirty step has been demoted to working reads; active result reads are clean.
  expect(feed.evidence().working.some((entry) => "source" in entry && entry.source === "step4")).toBe(true);
  expect(feed.readiness()).toMatchObject({ state: "missing-evidence", code: "answer_first.processing_declaration_missing" });
  expect(feed.amendProcessing({ sort: [{ field: "id", order: "asc" }] }, "Sort clean reads.")).toEqual({ ok: true, changed: true });
  expect(feed.readiness()).toEqual({ state: "ready" });
  expect(feed.rows().rows).toEqual([cleanOne, cleanTwo]);
});
