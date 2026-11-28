import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { beginAutomationStudioActionAssessment } from "../../../action-permission-requests/assessment-observation/index.ts";
import { runAutomationStudioLlmEvidenceLoop, type AutomationStudioLlmEvidenceLoopInput, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../evidence-loop.ts";

const complete = { kind: "complete", result: { done: true } };
const call = (callId: string, target: string) => ({ kind: "tool_call", callId, toolId: "host.act", input: { target }, act: `a${callId.replace(/\D/gu, "") || "1"}` });
const batch = (...actions: ReturnType<typeof call>[]) => ({ kind: "action_batch", actions });
const record = (value: unknown): JsonObject => value as JsonObject;

function fixture(options: {
  overrides?: Partial<AutomationStudioLlmEvidenceLoopInput>;
  answer?: ((value: JsonObject, ordinal: number) => Partial<AutomationStudioLlmEvidenceToolExecutionResult>) | undefined;
  decisions?: unknown[];
  assessment?: "none" | "auxiliary";
} = {}) {
  let ordinal = 0;
  const decide = vi.fn();
  for (const decision of options.decisions ?? [batch(call("c1", "one"), call("c2", "two")), complete]) decide.mockResolvedValueOnce(decision);
  const executeTool = vi.fn(async ({ value, callId, toolId }: Parameters<AutomationStudioLlmEvidenceLoopInput["executeTool"]>[0]): Promise<AutomationStudioLlmEvidenceToolExecutionResult> => {
    if (value.seed) return { kind: "llm_evidence_tool_execution", evidence: { ok: true, view: { source: "A", revision: 0, targets: ["one", "two", "three"] } }, effectApplied: false, draft: { actionId: "host.initial", effect: "observe", proposes: false } };
    ordinal += 1;
    if (options.assessment !== "none") {
      const assessment = beginAutomationStudioActionAssessment({ kind: options.assessment === "auxiliary" ? "flow_step" : "exploration_step", id: toolId, ref: callId });
      assessment.settle({ effect: { effectClass: "state", permissionConsequences: [], repeatSafe: true }, permitted: true });
    }
    return {
      kind: "llm_evidence_tool_execution", evidence: { ok: true, view: { source: "A", revision: ordinal, targets: ["one", "two", "three"] } }, effectApplied: true,
      stateDigests: { before: `s${ordinal - 1}`, after: `s${ordinal}` },
      draft: { actionId: "host.act", input: value, proposes: true, effect: "mutate" },
      ...options.answer?.(value, ordinal)
    };
  });
  const continuation = vi.fn<NonNullable<AutomationStudioLlmEvidenceLoopInput["validateActionContinuation"]>>(({ before, after, remaining }) => {
    const previous = record(record(before).view);
    const current = record(record(after).view);
    if (previous.source !== current.source) return { ok: false, reason: "target_changed" };
    if (remaining.some((action) => !(current.targets as string[]).includes(action.input.target as string))) return { ok: false, reason: "target_unavailable" };
    return { ok: true };
  });
  return {
    decide, executeTool, continuation,
    async run() {
      return runAutomationStudioLlmEvidenceLoop({
        tools: [{ toolId: "host.act", description: "Execute a host action.", effect: "mutate", perCallEffect: true, batchable: true, inputSchema: { type: "object" }, initialObservation: { input: { seed: true } } }],
        decide, executeTool, observedStateKeys: ["view"], validateActionContinuation: continuation, actionContinuationScope: { projectId: "project", flowId: "flow" },
        dryRun: false, toolFailures: "observe", ...options.overrides
      });
    },
    summary(index = 1) {
      const request = decide.mock.calls[index]![0] as Parameters<AutomationStudioLlmEvidenceLoopInput["decide"]>[0];
      return record([...request.evidence].reverse().find((entry) => entry.toolId === "core.action_batch")?.value);
    }
  };
}

describe("ordered new actions through ordinary settlement", () => {
  it("runs in order, drafts each action once, bills the response once and continues across benign state changes", async () => {
    const f = fixture({ decisions: [{ ...batch(call("c1", "one"), call("c2", "two")), usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, estimatedCostUsd: 0.01 } }, complete] });
    const result = await f.run();
    expect(result.ok).toBe(true);
    expect(f.executeTool.mock.calls.map(([request]) => request.value)).toEqual([{ seed: true }, { target: "one" }, { target: "two" }]);
    expect(result.steps.filter((step) => step.effect === "mutate").map((step) => step.callId)).toEqual(["c1", "c2"]);
    expect(result.accounting.totalTokens).toBe(120);
    expect(result.trace.filter((row) => row.usage)).toHaveLength(1);
    expect(f.continuation).toHaveBeenCalledWith(expect.objectContaining({ projectId: "project", flowId: "flow", remaining: [{ toolId: "host.act", input: { target: "two" } }] }));
    expect(f.summary()).toMatchObject({ status: "completed", executed: [{ callId: "c1", status: "succeeded" }, { callId: "c2", status: "succeeded" }], skipped: [], currentView: { callId: "c2", toolId: "host.act" } });
    expect(f.summary().currentView).not.toHaveProperty("value");
    expect((f.decide.mock.calls[0]![0] as { tools: unknown[] }).tools[0]).not.toHaveProperty("batchable");
  });

  it("stops on dispatch failure and reports the failed receipt and skipped actions", async () => {
    const f = fixture({ decisions: [batch(call("c1", "one"), call("c2", "two"), call("c3", "three")), complete], answer: (_value, ordinal) => ordinal === 2 ? { evidence: { ok: false, code: "host.failed", view: { source: "A", targets: ["one", "two", "three"] } }, effectApplied: false } : {} });
    await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(3);
    expect(f.summary()).toMatchObject({ reason: "dispatch_failed", executed: [{ status: "succeeded" }, { status: "failed" }], skipped: [{ callId: "c3", reason: "dispatch_failed" }] });
  });

  it.each([null, []])("uses declared holder.member observations and preserves a fresh empty value: %j", async (extracted) => {
    const before = { ok: true, source: { identity: "host.source" }, read: { extracted: [{ id: "old" }] } };
    const after = { ok: true, source: { identity: "host.source" }, read: { extracted } };
    const continuation = vi.fn(() => ({ ok: true as const }));
    const executeTool = vi.fn(async ({ value }: Parameters<AutomationStudioLlmEvidenceLoopInput["executeTool"]>[0]) => ({
      kind: "llm_evidence_tool_execution" as const, evidence: value.seed ? before : after, effectApplied: false
    }));
    const f = fixture({ overrides: {
      tools: [{ toolId: "host.act", description: "Read complete data.", effect: "observe", batchable: true, inputSchema: { type: "object" }, initialObservation: { input: { seed: true } } }],
      observedStateKeys: ["read.extracted"], executeTool, validateActionContinuation: continuation
    } });
    await f.run();
    expect(executeTool).toHaveBeenCalledTimes(3);
    expect(continuation).toHaveBeenCalledWith(expect.objectContaining({ before, after }));
    expect(f.summary()).toMatchObject({ status: "completed", currentView: { callId: "c2" } });
  });

  it.each(["target_changed", "target_unavailable"] as const)("stops when host continuity reports %s", async (reason) => {
    const f = fixture({ answer: () => ({ evidence: { ok: true, view: { source: reason === "target_changed" ? "B" : "A", targets: ["one"] } } }) });
    await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(2);
    expect(f.summary()).toMatchObject({ reason, skipped: [{ callId: "c2", reason }] });
  });

  it.each(["hook", "scope", "observation"] as const)("refuses continuation when %s is unavailable", async (missing) => {
    const f = fixture({ overrides: missing === "hook" ? { validateActionContinuation: undefined } : missing === "scope" ? { actionContinuationScope: undefined } : {}, answer: missing === "observation" ? () => ({ evidence: { ok: true } }) : undefined });
    await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(2);
    expect(f.summary()).toMatchObject({ reason: missing === "observation" ? "observation_unavailable" : "continuation_unavailable" });
  });

  it.each(["refused", "approved"] as const)("stops after a %s trusted lasting assessment", async (permission) => {
    const f = fixture({ answer: () => {
      const assessment = beginAutomationStudioActionAssessment({ kind: "exploration_step", id: "host.act", ref: "c1" });
      assessment.settle({ effect: { effectClass: "commit", permissionConsequences: ["modify_existing"] }, permitted: permission === "approved" });
      return permission === "refused" ? { evidence: { ok: false, code: "host.permission" }, effectApplied: false } : {};
    } });
    await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(2);
    expect(f.summary()).toMatchObject({ reason: "permission_required", skipped: [{ callId: "c2" }] });
  });

  it.each(["needed", "cleared"] as const)("stops after a %s person question from the host receipt", async (state) => {
    const f = fixture({ answer: () => state === "needed" ? { personNeeded: true } : { evidence: { ok: true, personCompletedCheck: true, view: { source: "A", targets: ["one", "two"] } } } });
    await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(2);
    expect(f.summary()).toMatchObject({ reason: "person_needed" });
  });

  it("keeps single-call compatibility and assigns unused receipt IDs across decisions", async () => {
    const f = fixture({ decisions: [call("c1", "one"), batch(call("c1", "two")), complete] });
    const result = await f.run();
    expect(result.ok).toBe(true);
    const ids = result.steps.filter((step) => step.effect === "mutate").map((step) => step.callId);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(f.summary(2)).toMatchObject({ executed: [{ requestedCallId: "c1", status: "succeeded" }] });
  });

  it("resumes only the skipped action after a partial batch", async () => {
    const f = fixture({ decisions: [batch(call("c1", "one"), call("c2", "two")), batch(call("c3", "two")), complete], answer: (_value, ordinal) => ordinal === 1 ? { evidence: { ok: true, personCompletedCheck: true, view: { source: "A", targets: ["one", "two"] } } } : {} });
    const result = await f.run();
    expect(result.ok).toBe(true);
    expect(f.executeTool.mock.calls.filter(([request]) => request.value.target === "one")).toHaveLength(1);
    expect(result.steps.filter((step) => step.effect === "mutate").map((step) => step.callId)).toEqual(["c1", "c3"]);
  });

  it("preserves an applied receipt and stops if an after-dispatch observer fails", async () => {
    let digests = 0;
    const f = fixture({ overrides: { captureStateDigest: async () => {
      digests += 1;
      if (digests === 4) throw new Error("observer unavailable after the action returned");
      return `state.${digests}`;
    } } });
    const result = await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(2);
    expect(result.steps.filter((step) => step.effect === "mutate")).toMatchObject([{ callId: "c1", effectApplied: true }]);
    expect(f.summary()).toMatchObject({ reason: "observation_failed", executed: [{ status: "succeeded" }], skipped: [{ callId: "c2", reason: "observation_failed" }] });
  });

  it.each([true, false])("does not accept a model input opt-in of %s", async (flag) => {
    const spoof = { ...call("c1", "one"), input: { target: "one", batchable: flag } };
    const f = fixture({ overrides: { tools: [{ toolId: "host.act", description: "A control without host admission.", effect: "mutate", inputSchema: { type: "object" } }] }, decisions: [{ kind: "action_batch", actions: [spoof] }, complete] });
    await f.run();
    expect(f.executeTool).not.toHaveBeenCalled();
    expect(f.summary()).toMatchObject({ reason: "action_not_executable", executed: [], skipped: [{ callId: "c1" }] });
  });

  it.each(["none", "auxiliary"] as const)("refuses continuation with %s completed primary permission assessment", async (assessment) => {
    const f = fixture({ assessment });
    await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(2);
    expect(f.summary()).toMatchObject({ reason: "permission_unavailable", executed: [{ status: "succeeded" }], skipped: [{ callId: "c2" }] });
  });

  it("checks the existing declared deadline before each later action", async () => {
    let now = 0;
    const f = fixture({ overrides: { budget: { maxDurationMs: 10_000, now: () => now } }, answer: () => {
      now = 20_000;
      return {};
    } });
    const result = await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(2);
    expect(f.decide).toHaveBeenCalledTimes(1);
    expect(result.trace.find((entry) => entry.toolId === "core.action_batch")).toMatchObject({ resultCode: "core.action_batch.stopped" });
  });

  it("applies the ordinary lasting-act loop check to a resumed batch", async () => {
    const repeated = { ...call("c2", "one"), act: "a1" };
    const f = fixture({ overrides: { loopSignal: () => "end", askedRepeats: () => 1 }, decisions: [batch(call("c1", "one")), batch(repeated), batch({ ...repeated, callId: "c3" }), complete] });
    const result = await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(3);
    expect(result.trace.some((entry) => entry.resultReason === "same_act")).toBe(true);
  });

  it("records denied batch members through the ordinary refusal history", async () => {
    const f = fixture({ overrides: { tools: [{ toolId: "host.act", description: "Unmarked host control.", effect: "mutate", perCallEffect: true, inputSchema: { type: "object" }, initialObservation: { input: { seed: true } } }] }, decisions: [batch(call("c1", "one")), batch(call("c2", "one")), complete] });
    const result = await f.run();
    expect(f.executeTool).toHaveBeenCalledTimes(1);
    expect(result.trace.filter((entry) => entry.resultCode === "llm_evidence_loop.not_offered")).toHaveLength(2);
    const shown = f.decide.mock.calls[2]![0] as { evidence: { toolId: string }[] };
    expect(shown.evidence.some((entry) => entry.toolId === "core.request_check")).toBe(true);
  });
});
