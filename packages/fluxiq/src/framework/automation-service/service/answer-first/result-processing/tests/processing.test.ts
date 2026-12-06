// The result processing in a live attempt (t970, phase 2): set by `core.set_result_processing`, it shapes the answer
// the completion check judges, and a filter that drops a right row is in front of the judge with the condition that
// dropped it -- its own proof, over rows a live run read, once caught a plausible filter dropping three right rows.
import { describe, expect, it } from "vitest";
import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import type { JsonObject } from "../../../../../../core/index.ts";
import { automationStudioAnswerFirstResultFeed } from "../../result-feed/index.ts";
import { automationStudioAnswerFirstTaskProcessing } from "../task.ts";
import { AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID } from "../../../../../../runtime/llm/index.ts";
import { MODEL_VIEW_PREVIEW_LEFT_OUT, MODEL_VIEW_PREVIEW_ROWS } from "../../../../../../runtime/model-presentation/index.ts";
import { automationStudioFlowLessJudgedSummary, type AutomationStudioFlowLessSummary, type AutomationStudioResultTrailStep } from "../../../../../../runtime/result-verification/index.ts";
import { automationStudioAnswerFirstCompletionCheck } from "../../completion/index.ts";
import { resultPipeline } from "../../result-feed/tests/pipeline.ts";
import type { AutomationStudioFlowDraftResultProcessing, AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstApplyCompletionProcessing } from "../completion.ts";
import { automationStudioAnswerFirstResultProcessingCall, automationStudioAnswerFirstResultProcessingExecutor, automationStudioAnswerFirstResultProcessingTools, automationStudioAnswerFirstStepsWithResultProcessing } from "../processing.ts";

const purse: Parameters<typeof automationStudioAnswerFirstCompletionCheck>[0]["purse"] = { keepBackForJudging: () => undefined };
const FIELDS = { title: ".name", price: ".price", badge: ".badge" };
/** A list where one pair's title goes on to name a case it ships with: a right row a careless filter drops. */
const PAGE: JsonObject[] = [
  { title: "Garden chair", price: "$40", badge: null },
  { title: "Garden chair cover", price: "$12", badge: null },
  { title: "Garden table with storage cover", price: "$90", badge: null },
  { title: "Patio heater", price: "$120", badge: "Featured" }
];

async function attempt() {
  const p = resultPipeline("List every piece of garden furniture, leaving out covers and anything featured, with columns title and price.");
  const value = p.input([], FIELDS);
  await p.read({ source: "s1", value, place: "page=1", rows: PAGE });
  const run: { result: typeof p.feed; trail: AutomationStudioResultTrailStep[]; resultProcessing?: AutomationStudioFlowDraftResultProcessing | undefined } = { result: p.feed, trail: [] };
  return { p, run, value };
}

describe("core.set_result_processing in an attempt", () => {
  it("is offered once beside the round's tools, answered here, and never sent to the domain", async () => {
    const { run } = await attempt();
    expect(automationStudioAnswerFirstResultProcessingTools([]).map((tool) => tool.toolId)).toEqual([AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID]);
    expect(automationStudioAnswerFirstResultProcessingTools(automationStudioAnswerFirstResultProcessingTools([]))).toHaveLength(1);
    const sent: string[] = [];
    const execute = automationStudioAnswerFirstResultProcessingExecutor(run, async (call) => {
      sent.push(call.toolId);
      return { ok: true };
    });
    await execute({ callId: "c1", toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID, value: { process: { where: [{ field: "badge", is: "absent" }] } } });
    await execute({ callId: "c2", toolId: "core.run_node", value: {} });
    expect(sent).toEqual(["core.run_node"]);
  });

  it("shapes the answer, hiding a mark it filters by and showing the person's columns", async () => {
    const { p, run } = await attempt();
    const answer = automationStudioAnswerFirstResultProcessingCall(run, { callId: "c1", toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID, value: { process: { where: [{ field: "badge", is: "absent" }] } } });
    expect(answer.evidence).toMatchObject({ ok: true, kept: 3, set: { columns: ["title", "price"] } });
    expect(p.feed.rows().rows).toEqual([{ title: "Garden chair", price: "$40" }, { title: "Garden chair cover", price: "$12" }, { title: "Garden table with storage cover", price: "$90" }]);
    expect(run.trail.map((step) => step.did)).toEqual([AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID]);
  });

  it("puts a filter that drops a right row in front of the judge, with the condition that dropped it", async () => {
    const { p, run } = await attempt();
    // Plausible, and wrong: "cover" also drops the table that comes with one.
    automationStudioAnswerFirstResultProcessingCall(run, { callId: "c1", toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID, value: { process: { where: [{ field: "badge", is: "absent" }, { field: "title", contains: "cover", not: true }] } } });
    expect(p.feed.rows().rows).toEqual([{ title: "Garden chair", price: "$40" }]);
    const judged: AutomationStudioFlowLessSummary[] = [];
    const check = automationStudioAnswerFirstCompletionCheck({
      instructions: "List every piece of garden furniture, leaving out covers and anything featured, with columns title and price.",
      rows: async () => p.feed.rows(),
      acts: () => [],
     
      endView: async () => undefined,
      witnesses: () => ({}),
      readPages: () => p.feed.readPages(),
      resultEvidence: () => p.feed.evidence(),
      trail: () => run.trail,
      judge: async (summary) => {
        judged.push(summary);
        return { verdict: "no", reason: "A table was left out.", checkedWhat: "the furniture" };
      },
      purse,
      say: () => undefined
    });
    await check.check({ summary: "Done." });
    const processing = judged[0]?.resultEvidence?.processing;
    expect(processing).toMatchObject({ collected: 4, leftOut: 3, kept: 1 });
    expect(processing?.filters).toContainEqual({ condition: "title not contains \"cover\"", leftOut: 2, leftOutOnlyByThis: ["Garden chair cover", "Garden table with storage cover"] });
    // As the judge's model is sent it: the row, and the words of the condition that dropped it, with the question that says how to read them.
    const sent = JSON.stringify(automationStudioFlowLessJudgedSummary(judged[0]!, []).sent);
    expect(sent).toContain("Garden table with storage cover");
    expect(sent).toContain("title not contains \\\"cover\\\"");
    expect(sent).toContain("resultEvidence.processing");
    // And the call itself is on the trail the judge reads.
    expect(sent).toContain(AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID);
  });

  it("refuses a declaration over a column the rows do not hold, and the answer stays as it was", async () => {
    const { p, run } = await attempt();
    const answer = automationStudioAnswerFirstResultProcessingCall(run, { callId: "c1", toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID, value: { process: { where: [{ field: "colour", is: "present" }] } } });
    expect(answer.evidence).toMatchObject({ ok: false, code: "result_processing.invalid" });
    expect(run.resultProcessing).toBeUndefined();
    expect(p.feed.rows().totalRows).toBe(4);
    expect(p.feed.evidence()).not.toHaveProperty("processing");
  });

  it("writes the declaration into the answer's step, so the Flow its steps assemble to applies it", async () => {
    const { p, run, value } = await attempt();
    automationStudioAnswerFirstResultProcessingCall(run, { callId: "c1", toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID, value: { process: { where: [{ field: "badge", is: "absent" }] } } });
    const steps = [p.step("s1", value), p.step("s9", p.input([], { title: ".other" }), 2)];
    const written = automationStudioAnswerFirstStepsWithResultProcessing({ ...run, steps });
    expect((written[0]!.input.parameters as JsonObject).recordOutput).toEqual({ process: { where: [{ field: "badge", is: "absent" }], columns: ["title", "price"] } });
    expect(written[1]).toBe(steps[1]);
    // The step's own declaration then shapes the answer as before, with no tool call held.
    const fresh = resultPipeline("List every piece of garden furniture, leaving out covers and anything featured, with columns title and price.");
    await fresh.read({ source: "s1", value: written[0]!.input, rows: PAGE });
    expect(fresh.feed.rows().totalRows).toBe(3);
  });

  it("returns a compact preview in amend while keeping 100% of rows and leftOutOnlyByThis for dataset and judge", async () => {
    const schema = {
      schemaVersion: "0.1" as const,
      fields: [
        { id: "account", label: "Account", valueType: "string" as const },
        { id: "owing", label: "Owing", valueType: "number" as const },
        { id: "paused", label: "Paused", valueType: "boolean" as const }
      ]
    };
    const manyRows: JsonObject[] = [
      ...Array.from({ length: 78 }, (_, index) => ({ account: `Acc ${index}`, owing: 100 + index, paused: false })),
      ...Array.from({ length: 120 }, (_, index) => ({ account: `Paused ${index}`, owing: 10 + index, paused: true }))
    ];
    const { automaticFeed } = await import("../../result-feed/tests/automatic-support.ts");
    const auto = automaticFeed({ where: [{ field: "paused", equals: true }], columns: ["account", "owing"] });
    auto.read("c1", manyRows, schema);
    const run = { result: auto.feed, trail: [] };
    const answer = automationStudioAnswerFirstResultProcessingCall(run, {
      callId: "amend.1",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { process: { where: [{ field: "paused", equals: false }], columns: ["account", "owing"] }, why: "Filter for unpaused accounts using boolean equals false." }
    });
    const evidence = answer.evidence as JsonObject & {
      rows: JsonObject[];
      filters: Array<{ leftOut: number; leftOutOnlyByThis: string[]; leftOutOnlyByThisNotShown?: number }>;
    };
    expect(evidence.ok).toBe(true);
    expect(evidence.kept).toBe(78);
    expect(evidence.leftOut).toBe(120);
    expect(evidence.shown).toBe(MODEL_VIEW_PREVIEW_ROWS);
    expect(evidence.rowsNotShown).toBe(78 - MODEL_VIEW_PREVIEW_ROWS);
    expect(evidence.rows).toHaveLength(MODEL_VIEW_PREVIEW_ROWS);
    expect(evidence.columnTypes).toEqual([
      { name: "account", label: "Account", type: "string" },
      { name: "owing", label: "Owing", type: "number" }
    ]);
    expect(evidence.filters[0]!.leftOutOnlyByThis).toHaveLength(MODEL_VIEW_PREVIEW_LEFT_OUT);
    expect(evidence.filters[0]!.leftOutOnlyByThisNotShown).toBe(120 - MODEL_VIEW_PREVIEW_LEFT_OUT);
    // 100% of rows and judge leftOutOnlyByThis stay intact!
    expect(auto.feed.rows().rows).toHaveLength(78);
    expect(auto.feed.evidence().processing!.filters[0]!.leftOutOnlyByThis).toHaveLength(120);
    expect((evidence as JsonObject).note).toContain("Result processing shapes only the final answer table and never filters which rows repeat over visits");
    expect((evidence as JsonObject).note).toContain("narrow the source list with the environment's filter controls before reading");
  });

  it("includes the repeat-over warning when where/anyOf/compare is set, and omits it when only columns/sort/clear are set", async () => {
    const { run } = await attempt();
    const filtered = automationStudioAnswerFirstResultProcessingCall(run, {
      callId: "c.filter",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { process: { where: [{ field: "badge", is: "absent" }] } }
    });
    expect((filtered.evidence as JsonObject).note).toContain("never filters which rows repeat over visits");

    const columnsOnly = automationStudioAnswerFirstResultProcessingCall(run, {
      callId: "c.cols",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { process: { columns: ["title", "price"] } }
    });
    expect((columnsOnly.evidence as JsonObject).note).toBeUndefined();

    const { automaticFeed } = await import("../../result-feed/tests/automatic-support.ts");
    const auto = automaticFeed({});
    auto.read("r1", [{ id: "1", title: "A", price: "$5", promoted: false, date: "2030-01-01" }]);
    const anyOfAnswer = automationStudioAnswerFirstResultProcessingCall({ result: auto.feed, trail: [] }, {
      callId: "amend.anyof",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { process: { anyOf: [[{ field: "promoted", equals: false }]], columns: ["title"] }, why: "Filter via anyOf." }
    });
    expect((anyOfAnswer.evidence as JsonObject).note).toContain("never filters which rows repeat over visits");

    const cleared = automationStudioAnswerFirstResultProcessingCall({ result: auto.feed, trail: [] }, {
      callId: "amend.clear",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { clear: true, why: "Clear filters." }
    });
    expect((cleared.evidence as JsonObject).note).toBeUndefined();
  });

  it("lets complete with process: null succeed on the first try after a lookup step read rows", async () => {
    const goal = "Look up one command and execute it.";
    const f = automationStudioAnswerFirstResultFeed({
      instructionText: goal,
      readRowsKey: "read.extracted",
      processingReferenceTimeMs: Date.UTC(2030, 0, 10, 12),
      processing: automationStudioAnswerFirstTaskProcessing({ instructionText: goal, declared: {}, kept: undefined, legacy: false })!
    });
    const value = { node: "commands.find", parameters: { read: { fields: { code: ".code" } } } };
    const schema: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: [{ id: "code", label: "Code", valueType: "string" }] };
    const rows = [{ code: "E-7702" }];
    f.expect({ kind: "add", position: 1, intermediate: false });
    f.called({ callId: "find.1", toolId: "core.run_node", value }, { kind: "llm_evidence_tool_execution", effectApplied: false, evidence: { read: { extracted: rows, listKey: "commands.find" } } }, { rows, schema, datasetId: "read.find.1", invalidCount: 0, truncated: false });
    f.draft([{ id: "find.1", callId: "find.1", position: 1, iteration: 1, disposition: "kept", proposes: true, effect: "observe", input: value, toolId: "core.run_node", actionId: "commands.find" } as AutomationStudioFlowDraftStep]);
    expect(f.rows()).toBeDefined();
    expect(f.readiness()).toMatchObject({ state: "missing-evidence", code: "answer_first.processing_declaration_missing" });

    const run = { result: f, trail: [] };
    const refusal = automationStudioAnswerFirstApplyCompletionProcessing(run, "complete.1", {
      process: null,
      why: "Action-only lookup and command execution; no data output is requested."
    });
    expect(refusal).toBeUndefined();
    expect(f.readiness()).toEqual({ state: "not-applicable" });
  });

  it("allows complete with process: null for non-tabular word-answer requests even after exploratory scalar read processing was set (MDN/YouTube Wave 8)", async () => {
    const { automaticFeed } = await import("../../result-feed/tests/automatic-support.ts");
    const auto = automaticFeed({});
    auto.read("r1", [{ value: "reduce(callbackFn, initialValue)" }], { schemaVersion: "0.1", fields: [{ id: "value", label: "Value", valueType: "string" }] });
    const run = { result: auto.feed, trail: [] };
    automationStudioAnswerFirstResultProcessingCall(run, {
      callId: "set.1",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { process: {}, why: "Read syntax row." }
    });
    expect(auto.feed.readiness()).toEqual({ state: "ready" });

    const refusal = automationStudioAnswerFirstApplyCompletionProcessing(
      run,
      "complete.prose",
      { process: null, why: "Prose explanation with no requested table." },
      { answer: "Takes callbackFn and initialValue and returns the final accumulated value." }
    );
    expect(refusal).toBeUndefined();
    expect(auto.feed.readiness()).toEqual({ state: "not-applicable" });
  });

  it("keeps already-valid set_result_processing on tabular tasks when complete omits or nulls process to retain it", async () => {
    const { automaticFeed } = await import("../../result-feed/tests/automatic-support.ts");
    const auto = automaticFeed({ columns: ["title"] });
    auto.read("r1", [{ id: "1", title: "Alpha", price: "$5", promoted: false, date: "2030-01-01" }]);
    const run = { result: auto.feed, trail: [] };
    const set = automationStudioAnswerFirstResultProcessingCall(run, {
      callId: "set.tab",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { process: { columns: ["title", "price"], where: [{ field: "promoted", equals: false }] }, why: "Filter and show asked columns." }
    });
    expect(set.resultCode).toBe("result_processing.set");

    expect(automationStudioAnswerFirstApplyCompletionProcessing(run, "complete.omit", { why: "Keep active processing." })).toBeUndefined();
    expect(automationStudioAnswerFirstApplyCompletionProcessing(run, "complete.null", { process: null, why: "Already configured." })).toBeUndefined();
    expect(auto.feed.readiness()).toEqual({ state: "ready" });
    expect(auto.feed.boundProcessing()).toMatchObject({ columns: ["title", "price"], where: [{ field: "promoted", equals: false }] });
  });

  it("shows output-alias mappings (name <- h3) clearly in set.declaration.bindings feedback without mutating stored schema bindings (Company Website Wave 8)", async () => {
    const goal = "List each engineer, with columns name and role.";
    const f = automationStudioAnswerFirstResultFeed({
      instructionText: goal,
      readRowsKey: "read.extracted",
      processingReferenceTimeMs: Date.UTC(2030, 0, 10, 12),
      processing: automationStudioAnswerFirstTaskProcessing({ instructionText: goal, declared: {}, kept: undefined, legacy: false })!
    });
    const schema: AutomationStudioRecordSchema = {
      schemaVersion: "0.1",
      fields: [
        { id: "h3", label: "h3 (name)", valueType: "string" },
        { id: "p_1", label: "p_1 (role)", valueType: "string" }
      ]
    };
    const rows = [{ h3: "Tomasz", p_1: "Technical Director" }];
    const value = { node: "env.read_list", parameters: { read: { fields: { h3: ".h3", p_1: ".p" } } } };
    f.expect({ kind: "add", position: 1, intermediate: false });
    f.called({ callId: "r1", toolId: "core.run_node", value }, { kind: "llm_evidence_tool_execution", effectApplied: false, evidence: { read: { extracted: rows, listKey: "team" } } }, { rows, schema, datasetId: "d1", invalidCount: 0, truncated: false });
    f.draft([{ id: "r1", callId: "r1", position: 1, iteration: 1, disposition: "kept", proposes: true, effect: "observe", input: value, toolId: "core.run_node", actionId: "env.read_list" } as AutomationStudioFlowDraftStep]);
    const run = { result: f, trail: [] };
    const answer = automationStudioAnswerFirstResultProcessingCall(run, {
      callId: "set.alias",
      toolId: AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID,
      value: { process: { columns: ["h3", "p_1"] }, why: "Select name and role columns." }
    });
    const bindings = ((answer.evidence as JsonObject).set as { declaration?: { bindings?: Record<string, string> } }).declaration?.bindings;
    expect(bindings).toMatchObject({ h3: "h3", p_1: "p_1", name: "name <- h3", role: "role <- p_1" });
    // Stored/bound declaration keeps strict field IDs:
    expect(f.boundProcessing()?.declaration?.bindings).toEqual({ h3: "h3", p_1: "p_1" });
  });
});
