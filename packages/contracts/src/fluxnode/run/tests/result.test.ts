// Run results: five endings, one of them failed with its code and cause, each consistent with its parts.
import { describe, expect, it } from "vitest";
import { FLUXNODE_PINNED_CHANGE_HELD, parseFluxNodeRunResult } from "../index.ts";

const ACHIEVED = {
  runId: "run_1",
  name: "market.cheapest-listings",
  specHash: "b".repeat(64),
  flowId: "flow_9",
  flowPath: "market/cheapest-listings",
  status: "achieved",
  outputs: { listings: [{ title: "Lens hood", price: 4.5, url: "https://market.example/1" }] },
  verdict: { label: "confirmed", by: "check" },
  path: "replayed",
  cost: { calls: 0, tokens: 0, usd: 0 },
  timings: { startedAt: 1_000, endedAt: 4_000, durationMs: 3_000 },
  lineage: [{ pointer: "/listings/0/title", runId: "run_1", stepId: "read-list", source: { kind: "read", readId: "read_3" } }],
  datasets: [{ datasetId: "ds_1", runId: "run_1", rowCount: 1 }],
  correlationId: "batch-7"
};

function codesOf(value: unknown): string[] {
  const parsed = parseFluxNodeRunResult(value);
  return parsed.ok ? [] : parsed.issues.map((issue) => `${issue.path} ${issue.code}`);
}

describe("parseFluxNodeRunResult", () => {
  it("accepts an achieved zero-call replay", () => {
    expect(codesOf(ACHIEVED)).toEqual([]);
  });

  it("takes an overrides digest, and only a sha-256 one", () => {
    expect(codesOf({ ...ACHIEVED, overridesDigest: "c".repeat(64) })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, overridesDigest: "nope" })).toHaveLength(1);
  });

  it("says what a pinned run replayed, and holds a change it would have made under its code with the proposal's identity", () => {
    const proposal = { proposalId: "proposal.0123456789abcdef", flowId: "flow_10", stepsDigest: "d".repeat(64), runId: "run_1", path: "repaired", proposedAt: 4_000 };
    expect(codesOf({ ...ACHIEVED, pinned: { flowVersion: 2, stepsDigest: "e".repeat(64) } })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, pinned: { flowVersion: 2, stepsDigest: "e".repeat(64), held: { code: FLUXNODE_PINNED_CHANGE_HELD, message: "Held as a proposal.", proposal } } })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, pinned: { flowVersion: 2, stepsDigest: "e".repeat(64), held: { code: "other", message: "Held.", proposal } } })).toHaveLength(1);
    expect(codesOf({ ...ACHIEVED, pinned: { flowVersion: 0, stepsDigest: "e".repeat(64) } })).toHaveLength(1);
    expect(codesOf({ ...ACHIEVED, pinned: { flowVersion: 1, stepsDigest: "e".repeat(64), held: { code: FLUXNODE_PINNED_CHANGE_HELD, message: "Held.", proposal: { ...proposal, stepsDigest: "short" } } } })).toHaveLength(1);
    expect(FLUXNODE_PINNED_CHANGE_HELD).toBe("fluxnode.pinned_change_held");
  });

  it("has a failed ending that names its code and its cause, and nothing to carry on", () => {
    const failed = { ...ACHIEVED, status: "failed", verdict: { label: "unverified" }, endingCode: "offline_engine_failed", endingCause: "The offline engine could not run the Flow on its recordings." };
    expect(codesOf(failed)).toEqual([]);
    expect(codesOf({ ...failed, endingCode: undefined })).toEqual(["/endingCode run_result.ending"]);
    expect(codesOf({ ...failed, endingCause: undefined })).toEqual(["/endingCause run_result.ending"]);
    expect(codesOf({ ...failed, endingCode: "made_up" })).toHaveLength(1);
    expect(codesOf({ ...failed, resumeHandle: "resume_0123456789abcdef" })).toEqual(["/resumeHandle run_result.resume_unexpected"]);
  });

  it("gives an ending code and cause only to a failed run", () => {
    expect(codesOf({ ...ACHIEVED, endingCode: "run_failed" })).toEqual(["/endingCode run_result.ending"]);
    expect(codesOf({ ...ACHIEVED, status: "stopped", verdict: { label: "unverified" }, endingCause: "Stopped." })).toEqual(["/endingCause run_result.ending"]);
  });

  it("refuses an achieved run with a refuted verdict", () => {
    expect(codesOf({ ...ACHIEVED, verdict: { label: "refuted", by: "check", reason: "wrong count" } })).toEqual(["/verdict run_result.achieved_refuted"]);
  });

  it("needs a resume handle exactly when budget is out or a person is needed", () => {
    expect(codesOf({ ...ACHIEVED, status: "budget_out", verdict: { label: "unverified" } })).toEqual(["/resumeHandle run_result.resume_missing"]);
    expect(codesOf({ ...ACHIEVED, status: "budget_out", verdict: { label: "unverified" }, resumeHandle: "resume_0123456789abcdef" })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, resumeHandle: "resume_0123456789abcdef" })).toEqual(["/resumeHandle run_result.resume_unexpected"]);
    expect(codesOf({ ...ACHIEVED, status: "waiting_for_person", verdict: { label: "unverified" }, resumeHandle: "resume_0123456789abcdef" })).toEqual(["/waitingFor run_result.waiting_for"]);
    expect(codesOf({ ...ACHIEVED, status: "waiting_for_person", verdict: { label: "unverified" }, resumeHandle: "resume_0123456789abcdef", waitingFor: "Sign in to market.example." })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, status: "stopped", verdict: { label: "unverified" } })).toEqual([]);
  });

  it("lets a stopped run carry a resume handle, and a setup wait say why", () => {
    const stopped = { ...ACHIEVED, status: "stopped", verdict: { label: "unverified" } };
    expect(codesOf({ ...stopped, resumeHandle: "resume_0123456789abcdef" })).toEqual([]);
    const waiting = { ...ACHIEVED, status: "waiting_for_person", verdict: { label: "unverified" }, resumeHandle: "resume_0123456789abcdef", waitingFor: "Add a model key in the panel." };
    expect(codesOf({ ...waiting, waitingReason: "setup" })).toEqual([]);
    expect(codesOf({ ...waiting, waitingReason: "person" })).toEqual([]);
    expect(codesOf({ ...waiting, waitingReason: "other" })).toHaveLength(1);
    expect(codesOf({ ...ACHIEVED, waitingReason: "setup" })).toEqual(["/waitingReason run_result.waiting_reason"]);
    expect(codesOf({ ...stopped, waitingReason: "person" })).toEqual(["/waitingReason run_result.waiting_reason"]);
  });

  it("takes a wait for a client, and the inputs a run that can be carried on needs again, by any name an input may have", () => {
    const waiting = { ...ACHIEVED, status: "waiting_for_person", verdict: { label: "unverified" }, resumeHandle: "resume_0123456789abcdef", waitingFor: "Connect a Kiosk client, then carry this on." };
    expect(codesOf({ ...waiting, waitingReason: "client" })).toEqual([]);
    const secretInputsNeeded = [{ name: "code", takes: "text" }, { name: "rows", takes: "json" }];
    expect(codesOf({ ...waiting, secretInputsNeeded })).toEqual([]);
    const spent = { ...ACHIEVED, status: "budget_out", verdict: { label: "unverified" }, resumeHandle: "resume_0123456789abcdef" };
    expect(codesOf({ ...spent, secretInputsNeeded })).toEqual([]);
    const many = Array.from({ length: 600 }, (_, index) => ({ name: `${"n".repeat(300)} ${index}`, takes: "text" }));
    expect(codesOf({ ...waiting, secretInputsNeeded: many })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, secretInputsNeeded })).toEqual(["/secretInputsNeeded run_result.secret_inputs_needed"]);
    expect(codesOf({ ...waiting, secretInputsNeeded: [] })).toHaveLength(1);
    expect(codesOf({ ...waiting, secretInputsNeeded: [{ name: "code", takes: "text", value: "x" }] })).toHaveLength(1);
  });

  it("takes the project and attempt a run happened in", () => {
    expect(codesOf({ ...ACHIEVED, projectId: "proj_1", attemptId: "att_1" })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, projectId: "bad id" })).toHaveLength(1);
  });

  it("holds a verdict's by and reason to its label", () => {
    expect(codesOf({ ...ACHIEVED, verdict: { label: "confirmed" } })).toEqual(["/verdict/by verdict.by"]);
    expect(codesOf({ ...ACHIEVED, status: "stopped", verdict: { label: "unverified", by: "judge" } })).toEqual(["/verdict/by verdict.by"]);
    expect(codesOf({ ...ACHIEVED, status: "stopped", verdict: { label: "refuted", by: "type" } })).toEqual(["/verdict/reason verdict.reason_missing"]);
  });

  it("refuses times out of order, a lineage read with no step, and unknown keys", () => {
    expect(codesOf({ ...ACHIEVED, timings: { startedAt: 5, endedAt: 4, durationMs: 0 } })).toEqual(["/timings/endedAt run_result.time_order"]);
    expect(codesOf({ ...ACHIEVED, lineage: [{ pointer: "/a", runId: "run_1", source: { kind: "read", readId: "r" } }] })).toEqual(["/lineage/0/stepId lineage.step_missing"]);
    expect(codesOf({ ...ACHIEVED, lineage: [{ pointer: "/a", runId: "run_1", source: { kind: "input", pointer: "/query" } }] })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, failure: "x" })).toEqual([" unrecognized_keys"]);
  });

  it("t1131 finding 16: lists a dataset for each step of the largest pipeline, so a result never drops one", () => {
    const datasets = Array.from({ length: 200 }, (_, at) => ({ datasetId: `ds_${at}`, runId: "run_1", rowCount: 1 }));
    expect(codesOf({ ...ACHIEVED, datasets })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, datasets: [...datasets, { datasetId: "ds_200", runId: "run_1", rowCount: 1 }] })).toHaveLength(1);
  });

  it("carries an optional prediction summary when a run reports one", () => {
    const prediction = {
      mode: "shadow",
      totalDecisions: 4,
      predicted: 3,
      hits: 2,
      misses: 0,
      overrides: 1,
      editsPromoted: 0,
      speculativeExecuted: 0,
      speculativeSucceeded: 0,
      speculativeFallbacks: 0,
      prepHintsEmitted: 0,
      estimatedLlmCallsSaved: 0,
      estimatedLatencySavedMs: 0,
      estimatedCostSavedUsd: 0
    };
    expect(codesOf({ ...ACHIEVED, prediction })).toEqual([]);
    expect(codesOf({ ...ACHIEVED, prediction: { ...prediction, hits: -1 } })).toHaveLength(1);
  });
});
