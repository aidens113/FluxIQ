// Run requests: one target, inputs checked against an inline spec.
import { describe, expect, it } from "vitest";
import { checkFluxNodeRunInputs, parseFluxNodeRunRequest } from "../index.ts";
import { parseFluxNodeSpec, type FluxNodeSpecInput } from "../../spec/index.ts";

const SPEC: FluxNodeSpecInput = {
  name: "market.cheapest-listings",
  runtime: "web",
  goal: "Find the {count} cheapest {query}.",
  start: "https://market.example/",
  inputs: { type: "object", properties: { query: { type: "string" }, count: { type: "integer", maximum: 10 } }, required: ["query"] },
  scope: { sites: ["market.example"], acts: [] }
};

function codesOf(value: unknown): string[] {
  const parsed = parseFluxNodeRunRequest(value);
  return parsed.ok ? [] : parsed.issues.map((issue) => `${issue.path} ${issue.code}`);
}

describe("parseFluxNodeRunRequest", () => {
  it("accepts an inline spec with fitting inputs, a name, or a resume handle", () => {
    expect(codesOf({ spec: SPEC, inputs: { query: "lens hood", count: 3 }, correlationId: "batch-7", idempotencyKey: "k1" })).toEqual([]);
    expect(codesOf({ name: "market.cheapest-listings", specHash: "a".repeat(64), inputs: { query: "x" }, options: { budgetUsd: 0 } })).toEqual([]);
    expect(codesOf({ resumeHandle: "resume_0123456789abcdef" })).toEqual([]);
    expect(codesOf({ pipeline: { name: "market.price-watch", source: { kind: "input", field: "queries" }, steps: [{ id: "top", kind: "limit", count: 10 }] }, inputs: { queries: ["a"] } })).toEqual([]);
  });

  it("refuses no target or two, a spec hash without a name, and inputs on a resume", () => {
    expect(codesOf({ inputs: {} })).toEqual([" run_request.target"]);
    expect(codesOf({ spec: SPEC, name: "a", inputs: { query: "x", count: 1 } })).toEqual([" run_request.target"]);
    expect(codesOf({ name: "a", pipeline: { name: "a", source: { kind: "input", field: "q" }, steps: [{ id: "top", kind: "limit", count: 1 }] } })).toEqual([" run_request.target"]);
    expect(codesOf({ resumeHandle: "resume_0123456789abcdef", specHash: "a".repeat(64) })).toEqual(["/specHash run_request.spec_hash_without_name"]);
    expect(codesOf({ resumeHandle: "resume_0123456789abcdef", inputs: {} })).toEqual(["/inputs run_request.inputs_on_resume"]);
  });

  it("takes a strict context, and refuses it with a pipeline", () => {
    const context = {
      home: { projectId: "proj_1" },
      conversationId: "conv_1",
      confirmActs: "at_start",
      evidence: { recordingIds: ["rec_1", "rec_2"] },
      processing: { dedupe: true },
      interpretationSpend: { usd: 0.01, calls: 2 },
      taskIdentity: "words",
      clientSessionId: "client_1",
      humanness: 40
    };
    expect(codesOf({ spec: SPEC, inputs: { query: "x", count: 1 }, context })).toEqual([]);
    expect(codesOf({ name: "a", context: {} })).toEqual([]);
    expect(codesOf({ name: "a", context: { extra: 1 } })).toEqual(["/context unrecognized_keys"]);
    expect(codesOf({ name: "a", context: { confirmActs: "always" } })).toHaveLength(1);
    expect(codesOf({ name: "a", context: { taskIdentity: "hash" } })).toHaveLength(1);
    expect(codesOf({ name: "a", context: { humanness: 101 } })).toHaveLength(1);
    expect(codesOf({ name: "a", context: { humanness: -1 } })).toHaveLength(1);
    expect(codesOf({ name: "a", context: { evidence: { recordingIds: [] } } })).toHaveLength(1);
    expect(codesOf({ name: "a", context: { evidence: { recordingIds: Array.from({ length: 21 }, (_, i) => `r${i}`) } } })).toHaveLength(1);
    expect(codesOf({ name: "a", context: { interpretationSpend: { usd: -1, calls: 0 } } })).toHaveLength(1);
    expect(codesOf({ name: "a", context: { home: { projectId: "bad id" } } })).toHaveLength(1);
    const pipeline = { name: "market.price-watch", source: { kind: "input", field: "q" }, steps: [{ id: "top", kind: "limit", count: 1 }] };
    expect(codesOf({ pipeline, inputs: { q: ["a"] }, context: {} })).toEqual(["/context run_request.context_on_pipeline"]);
  });

  it("allows addBudgetUsd only with a resume handle", () => {
    expect(codesOf({ resumeHandle: "resume_0123456789abcdef", addBudgetUsd: 0.5 })).toEqual([]);
    expect(codesOf({ resumeHandle: "resume_0123456789abcdef", addBudgetUsd: -1 })).toHaveLength(1);
    expect(codesOf({ name: "a", addBudgetUsd: 0.5 })).toEqual(["/addBudgetUsd run_request.add_budget_without_resume"]);
  });

  it("allows secretInputs only with a resume handle, as an object", () => {
    expect(codesOf({ resumeHandle: "resume_0123456789abcdef", secretInputs: { code: "card-code-5521" } })).toEqual([]);
    expect(codesOf({ resumeHandle: "resume_0123456789abcdef", secretInputs: "card-code-5521" })).toHaveLength(1);
    expect(codesOf({ name: "a", secretInputs: { code: "card-code-5521" } })).toEqual(["/secretInputs run_request.secret_inputs_without_resume"]);
  });

  it("checks inputs against an inline spec, at their pointers", () => {
    expect(codesOf({ spec: SPEC, inputs: { query: 3, count: 11 } })).toEqual(["/inputs/query inputs.type", "/inputs/count inputs.maximum"]);
    expect(codesOf({ spec: SPEC, inputs: { query: "x" } })).toEqual(["/inputs/count inputs.goal_input_missing"]);
    expect(codesOf({ spec: SPEC })).toEqual(["/inputs/query inputs.required", "/inputs/count inputs.goal_input_missing"]);
  });

  it("refuses retries below the floor in an override", () => {
    expect(codesOf({ name: "a", options: { retries: 1 } })).toEqual(["/options/retries too_small"]);
  });
});

describe("overrides and options on a resume", () => {
  it("refuses both, since a resumed run keeps its first ones, and accepts overrides on a new run", () => {
    const resume = "resume_0123456789abcdef";
    expect(codesOf({ resumeHandle: resume, overrides: { pace: { minStepGapMs: 5 } } })).toEqual(["/overrides run_request.overrides_on_resume"]);
    expect(codesOf({ resumeHandle: resume, options: { budgetUsd: 2 } })).toEqual(["/options run_request.options_on_resume"]);
    expect(codesOf({ name: "a", overrides: { pace: { minStepGapMs: 5 } } })).toEqual([]);
    expect(codesOf({ name: "a", overrides: { prompts: { "core.output_rules": { mode: "append", text: "x" } } } })).toEqual(["/overrides/prompts/core.output_rules overrides.section_locked"]);
  });

  it("refuses overrides on an inline pipeline run, which takes options only", () => {
    const pipeline = { name: "a.b", source: { kind: "input", field: "q" }, steps: [{ id: "top", kind: "limit", count: 1 }] };
    expect(codesOf({ pipeline, inputs: { q: ["x"] }, overrides: { judgeCriteria: ["x"] } })).toEqual(["/overrides run_request.overrides_on_pipeline"]);
    expect(codesOf({ pipeline, inputs: { q: ["x"] }, options: { retries: 5 } })).toEqual([]);
  });
});

describe("checkFluxNodeRunInputs", () => {
  it("accepts any object when inputs are undeclared and the goal names none", () => {
    const parsed = parseFluxNodeSpec({ name: "a", runtime: "linux", goal: "List files.", start: "bash", scope: { acts: [] } });
    if (!parsed.ok) throw new Error("spec");
    expect(checkFluxNodeRunInputs(parsed.value, { anything: [1, 2] })).toEqual([]);
  });
});
