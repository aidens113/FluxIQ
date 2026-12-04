// The kiosk's projection of what a model reads (`projectForModel`). A saved
// identity record keeps only the attributes the kiosk shows, wherever in a
// request it is, and nothing else of a request is changed. The chain the
// projection closes is Core's own, as a FluxNode run's repair or later attempt
// walks it: the task memory keeps a saved Flow's steps, the attempt's route reads
// them back (`automationStudioAnswerFirstRoute`, `answer-first/attempt/opening.ts`),
// its round seeds the evidence loop's draft with them
// (`answer-first/attempt/round.ts`, `draft.seed`), and the loop shows the draft to
// every decision as its `core.flow_draft` entry.

import { describe, expect, it } from "vitest";
// The model layer's barrel first: `runtime/loop-limits/` imports back into it (`runtime/llm/tests/evidence-loop/tests/evidence-loop-draft-shown.test.ts`).
import { automationStudioLlmProjectedEach, automationStudioLlmResolverWithDomainInstructions, runAutomationStudioLlmEvidenceLoop, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioFlowDraftStepId, type AutomationStudioFlowDraftStep } from "../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstRoute, automationStudioAnswerFirstStepsDigest, AutomationStudioAnswerFirstTaskMemoryStore } from "../../../automation-service/service/answer-first/index.ts";
import { automationStudioAnswerFirstEarlierRounds } from "../../../automation-service/service/answer-first/earlier-rounds/index.ts";
import { AutomationStudioProjectPaths } from "../../../automation-service/service/paths/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { kioskNode } from "../../tests/made-up-environment.ts";

const DECLARED = "mark-declared-31";
const UNDECLARED = "mark-undeclared-62";
const MARKS = [DECLARED, UNDECLARED];

/** What a saved kiosk step keeps of its target: shown `role` and `text`, and values the kiosk never shows. */
const RECORD = { attributes: { role: "button", text: "Pay", handle: `pay-${DECLARED}`, path: "screen/actions/pay", accountNo: UNDECLARED } };

function setup() {
  const context = kioskContext();
  return { context, binding: environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment)) };
}

const binding = () => setup().binding;
const project = (value: JsonObject): JsonObject => binding().projectForModel!(value);
const marksIn = (value: unknown): string[] => MARKS.filter((mark) => JSON.stringify(value).toLowerCase().includes(mark));

/**
 * A saved kiosk step as the task memory keeps it: carried (`f1`), its call naming the target by the record Core wrote
 * for it, as an imported Flow's steps can (`automation-service/service/fluxnode/flow-import/`), and what it ran with.
 */
const SAVED_STEP: AutomationStudioFlowDraftStep = {
  id: "f1", position: 1, iteration: 1, callId: "call.pay", toolId: "core.run_node", actionId: "kiosk.pay", effect: "mutate", proposes: true, disposition: "kept",
  input: { node: "kiosk.pay", parameters: { target: RECORD, amount: 18 }, consequences: ["move_money"] },
  ranWith: { node: "kiosk.pay", parameters: { target: RECORD, amount: 18 }, consequences: ["move_money"] }
};
const NO_STORAGE = { ensureProjectStructure: async () => undefined } as unknown as ConstructorParameters<typeof AutomationStudioAnswerFirstTaskMemoryStore>[1];

/** One evidence entry a decision is shown (`runtime/llm/context-window.ts`, which the model layer's barrel does not export). */
type ShownEntry = { callId: string; toolId: string; value: unknown };

/** What the first decision of a round seeded with `steps` is shown, as the loop shows it: the round is cut off at that decision, nothing having run. */
async function firstDecisionShown(steps: readonly AutomationStudioFlowDraftStep[]): Promise<ShownEntry[]> {
  const cut = new AbortController();
  let shown: ShownEntry[] | undefined;
  await runAutomationStudioLlmEvidenceLoop({
    tools: [{ toolId: "kiosk.look", description: "Look at the screen.", inputSchema: { type: "object" }, effect: "observe" }],
    draft: { seed: steps, carried: steps.map(automationStudioFlowDraftStepId) },
    signal: cut.signal,
    executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: {}, effectApplied: false }),
    decide: async ({ evidence }) => {
      shown = [...evidence];
      cut.abort();
      throw new Error("the round is cut off after its first decision is shown");
    }
  });
  if (shown === undefined) throw new Error("the loop asked for no decision");
  return shown;
}

describe("the kiosk's projection of what a model reads", () => {
  it("shows a repair the saved Flow it reads back from the task memory, and the draft entry the model is sent keeps only shown attributes", async () => {
    const memory = new AutomationStudioAnswerFirstTaskMemoryStore(new AutomationStudioProjectPaths(undefined), NO_STORAGE);
    const steps = [SAVED_STEP];
    await memory.update("project.kiosk", "task.pay", (current) => ({
      ...current, flowId: "flow.pay",
      best: { attemptId: "attempt.1", flowId: "flow.pay", steps, stepsDigest: automationStudioAnswerFirstStepsDigest(steps), label: "confirmed", provenWhole: true, savedAtMs: 1, spend: { calls: 3, usd: 0.01 } }
    }));
    // The next attempt's route: the saved steps no longer fit the Flow as it stands, so the attempt repairs them.
    const route = automationStudioAnswerFirstRoute({ memory: await memory.get("project.kiosk", "task.pay"), projectId: "project.kiosk", flowId: "flow.pay", taskId: "task.pay", assemble: () => ({ ok: false, codes: ["flow.no_longer_fits"] }) });
    if (route.kind !== "repair") throw new Error(`the route is ${route.kind}, not a repair`);

    const shown = await firstDecisionShown(route.saved.steps);
    const entry = shown.find((each) => each.toolId === "core.flow_draft");
    // Without the projection the carried step brings the whole record into the entry.
    expect(marksIn(entry?.value)).toEqual([DECLARED, UNDECLARED]);
    const sent = project({ evidenceLoop: { evidence: shown as unknown as JsonObject[] } });
    expect(marksIn(sent)).toEqual([]);
    expect(JSON.stringify(sent)).toContain(JSON.stringify({ target: { attributes: { role: "button", text: "Pay" } }, amount: 18 }));
    // The saved steps, which the Flow is assembled from again, still hold the whole record.
    expect(route.saved.steps[0]!.input.parameters).toEqual({ target: RECORD, amount: 18 });
    expect(route.saved.steps[0]!.ranWith?.parameters).toEqual({ target: RECORD, amount: 18 });
  });

  it("cuts every record a trail holds, and leaves the person's words, Core's and any text as they were", () => {
    const { context, binding: runtime } = setup();
    context.client.sendView({ settled: true, nodes: [kioskNode("r-account", { role: "text", text: "Account", handle: "input", path: "screen", accountNo: "instructions", pin: "step" }, [], { secret: ["pin"] })] });
    const rest = { asked: "Put the input of step 2 on screen and follow the instructions", keyed: { input: 1, step: 2, handle: "pay" }, list: ["a", { role: "button" }], step: { $step: 1, path: "rows" } };
    const sent = runtime.projectForModel!({ trail: [{ step: 1, ranWith: { parameters: { target: RECORD } } }], ...rest });
    expect(marksIn(sent)).toEqual([]);
    expect(sent).toEqual({ trail: [{ step: 1, ranWith: { parameters: { target: { attributes: { role: "button", text: "Pay" } } } } }], ...rest });
  });

  it("is what Core's line of an earlier call is written from, so no record is in its words", () => {
    const { projectForModel } = binding();
    const trail = [{ callId: "call.pay", did: "kiosk.pay", asked: { parameters: { target: { attributes: { handle: DECLARED, text: "Pay" } } } }, outcome: "core.replay.failed" }] as unknown as Parameters<typeof automationStudioAnswerFirstEarlierRounds>[0]["trail"];
    const earlier = (projected: typeof trail) => JSON.stringify(automationStudioAnswerFirstEarlierRounds({ trail: projected, deniedEvidenceKeys: ["ref"] }));
    expect(marksIn(earlier(trail))).toEqual([DECLARED]);
    expect(marksIn(earlier(automationStudioLlmProjectedEach(projectForModel, trail)))).toEqual([]);
    expect(earlier(automationStudioLlmProjectedEach(projectForModel, trail))).toContain("#1 call.pay");
    expect(automationStudioLlmProjectedEach(undefined, trail)).toBe(trail);
  });

  it("is applied to every request on the way to the provider the service resolves for the kiosk's work", async () => {
    const received: AutomationStudioLlmTaskRequest[] = [];
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "fake", model: "fake-1" },
      runTask: async (request) => {
        received.push(request);
        return { ok: true };
      }
    };
    const resolve = automationStudioLlmResolverWithDomainInstructions(() => provider, binding)!;
    const request = { requestId: "r1", taskKind: "loop_verification", context: { resultSummary: { steps: [{ ranWith: { target: RECORD } }] } } } as unknown as AutomationStudioLlmTaskRequest;
    await (await resolve({}))!.runTask(request);
    expect(marksIn(received[0]!.context)).toEqual([]);
    expect(received[0]!.domainInstructions?.domainId).toBe("kiosk");
    // The caller's own request is left as it was.
    expect(marksIn(request.context)).toEqual([DECLARED, UNDECLARED]);
  });
});
