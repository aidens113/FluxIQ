import { describe, expect, it, vi } from "vitest";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstResultFeed } from "../../result-feed/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../../attempt/index.ts";
import { automationStudioAnswerFirstDraftAssembled } from "../assembled.ts";

// A run that explores on top of steps the Flow saved under another task (the `build` route's `related`: "a known start only,
// never run") must draft each step once: the known start's steps this attempt never ran are not the Flow's, or the Flow done
// whole does the work twice (t1125, item 2).
const PLAN = { plan: { schemaVersion: "0.1", subflows: [] }, risk: "low", subflows: [] };
const seen: { kept: string[] } = { kept: [] };

vi.mock("../../../../../../runtime/llm/index.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../../../runtime/llm/index.ts")>()),
  checkAutomationStudioFlowBootstrapCompletion: async (input: { result: { summary: string }; draftSteps: readonly { id?: string; disposition: string }[] }) => (seen.kept = input.draftSteps.filter((step) => step.disposition === "kept").map((step) => step.id ?? "?"), { ok: true, summary: input.result.summary, buildPlan: PLAN })
}));

const step = (position: number, id: string, rest: Partial<AutomationStudioFlowDraftStep> = {}): AutomationStudioFlowDraftStep => ({
  position, id, iteration: position, actionId: "site.press", toolId: "core.run_node", input: { node: "site.press", parameters: { target: { handle: id } } },
  effect: "mutate", effectApplied: true, proposes: true, disposition: "kept", ...rest
});

function runOf(input: { startedWith: AutomationStudioFlowDraftStep[]; steps: AutomationStudioFlowDraftStep[]; route: AutomationStudioAnswerFirstAttemptRun["route"] }): AutomationStudioAnswerFirstAttemptRun {
  return {
    ...input,
    result: automationStudioAnswerFirstResultFeed({ instructionText: "do the task", readRowsKey: undefined }),
    input: { projectId: "p", flowId: "f", registry: {}, resolution: {}, size: {}, binding: {}, routing: { signaturesOf: () => undefined }, instructionText: "do the task", startLocation: "https://site.example/" }
  } as unknown as AutomationStudioAnswerFirstAttemptRun;
}

describe("the assembly of an attempt that explored on a known start", () => {
  const known = [step(1, "d1"), step(2, "d2")];
  const route = (kind: "build" | "use") => (kind === "build" ? { kind, notes: [], related: { steps: known, flowId: "f" } } : { kind, notes: [], saved: { steps: known } }) as unknown as AutomationStudioAnswerFirstAttemptRun["route"];

  it("leaves out the known start's steps this attempt never ran, and keeps its own", async () => {
    seen.kept = [];
    const own = [step(3, "d3"), step(4, "d4")];
    const made = await automationStudioAnswerFirstDraftAssembled(runOf({ startedWith: known, steps: [...known, ...own], route: route("build") }), "Done.");
    expect(made.ok).toBe(true);
    expect(seen.kept).toEqual(["d3", "d4"]);
  });

  it("keeps a known-start step the attempt reran, as the rerun that stands in its place", async () => {
    seen.kept = [];
    const rerun = step(5, "d5", { standsFor: "d1" });
    await automationStudioAnswerFirstDraftAssembled(runOf({ startedWith: known, steps: [rerun, known[1]!, { ...known[0]!, disposition: "dropped", replacedBy: "d5" }], route: route("build") }), "Done.");
    expect(seen.kept).toEqual(["d5"]);
  });

  it("holds a saved Flow's own steps, which are the Flow whether or not they ran again", async () => {
    seen.kept = [];
    await automationStudioAnswerFirstDraftAssembled(runOf({ startedWith: known, steps: [...known, step(3, "d3")], route: route("use") }), "Done.");
    expect(seen.kept).toEqual(["d1", "d2", "d3"]);
  });
});
