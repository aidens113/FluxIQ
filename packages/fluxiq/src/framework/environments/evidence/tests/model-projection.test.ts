// The kiosk's projection of model text (`projectForModel`). A saved identity
// record exactly as Core writes it keeps only the attributes the kiosk shows;
// any other value shaped like a record or an attribute map, however it is
// wrapped or written, is withheld whole; and text that repeats a value the
// model is not shown, of a record in the request or a view the client sent, is
// withheld whole. The chain the projection closes is Core's own, as a FluxNode
// run's repair or later attempt walks it: the task memory keeps a saved Flow's
// steps, the attempt's route reads them back (`automationStudioAnswerFirstRoute`,
// `answer-first/attempt/opening.ts`), its round seeds the evidence loop's draft
// with them (`answer-first/attempt/round.ts`, `draft.seed`), and the loop shows
// the draft to every decision as its `core.flow_draft` entry.

import { ENVIRONMENT_TEXT_WITHHELD_SENTENCE } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
// The model layer's barrel first: `runtime/loop-limits/` imports back into it (`runtime/llm/tests/evidence-loop/tests/evidence-loop-draft-shown.test.ts`).
import { automationStudioLlmResolverWithDomainInstructions, runAutomationStudioLlmEvidenceLoop, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioFlowDraftStepId, type AutomationStudioFlowDraftStep } from "../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstRoute, automationStudioAnswerFirstStepsDigest, AutomationStudioAnswerFirstTaskMemoryStore } from "../../../automation-service/service/answer-first/index.ts";
import { AutomationStudioProjectPaths } from "../../../automation-service/service/paths/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { kioskNode } from "../../tests/made-up-environment.ts";

const DECLARED = "mark-declared-31";
const UNDECLARED = "mark-undeclared-62";
const SECRET = "mark-secret-93";
const MARKS = [DECLARED, UNDECLARED, SECRET];
const RECORD_WITHHELD = `${ENVIRONMENT_TEXT_WITHHELD_SENTENCE} (environment.record_withheld)`;
const VALUE_WITHHELD = `${ENVIRONMENT_TEXT_WITHHELD_SENTENCE} (environment.value_withheld)`;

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

  it("projects records at any depth and records written as JSON inside text, and withholds a node whole", () => {
    const node = { ref: "r-pin", attributes: { role: "field", text: "PIN", value: SECRET, pin: SECRET, accountNo: UNDECLARED }, actions: ["type"], secret: ["value", "pin"] };
    const sent = project({
      trail: [{ step: 1, ranWith: { parameters: { target: RECORD } } }, { node }],
      script: `kiosk.pay target=${JSON.stringify(RECORD)} amount=18`,
      spaced: `{ "attributes" : ${JSON.stringify(RECORD.attributes, null, 2)} }`
    });
    expect(marksIn(sent)).toEqual([]);
    expect(sent.trail).toEqual([{ step: 1, ranWith: { parameters: { target: { attributes: { role: "button", text: "Pay" } } } } }, { node: RECORD_WITHHELD }]);
    expect(sent.script).toBe("kiosk.pay target={\"attributes\":{\"role\":\"button\",\"text\":\"Pay\"}} amount=18");
    expect(sent.spaced).toBe("{\"attributes\":{\"role\":\"button\",\"text\":\"Pay\"}}");
  });

  it("withholds whole text holding a record that cannot be read, and leaves values that hold none as they were", () => {
    const cut = `target={"attributes":{"role":"button","handle":"pay-${DECLARED}"`;
    const sent = project({ cut, plain: "Pay 18 at the kiosk", count: 3, flag: true, none: null, list: ["a", { role: "button" }], step: { $step: 1, path: "rows" } });
    expect(marksIn(sent)).toEqual([]);
    expect(sent).toEqual({ cut: RECORD_WITHHELD, plain: "Pay 18 at the kiosk", count: 3, flag: true, none: null, list: ["a", { role: "button" }], step: { $step: 1, path: "rows" } });
  });

  it("withholds whole every value shaped like a record that is not one exactly as Core writes it", () => {
    const record = { attributes: { role: "button", text: "Pay", handle: `pay-${DECLARED}`, accountNo: UNDECLARED } };
    const sent = project({
      exact: { target: record },
      extraKey: { target: { ...record, version: 1 } },
      flatMap: { target: { role: "button", text: "Pay", handle: `pay-${DECLARED}` } },
      reEncoded: { line: JSON.stringify({ inner: JSON.stringify(record) }) },
      otherQuoting: { line: `kiosk.pay target={'attributes': {'text': 'Pay', 'handle': 'pay-${DECLARED}'}}` },
      otherCasing: { target: { Attributes: record.attributes } },
      wrongValue: { target: { attributes: { text: "Pay", handle: { inner: { deeper: DECLARED } } } } }
    });
    expect(marksIn(sent)).toEqual([]);
    expect(sent.exact).toEqual({ target: { attributes: { role: "button", text: "Pay" } } });
    for (const name of ["extraKey", "flatMap", "otherCasing", "wrongValue"]) expect((sent[name] as JsonObject).target).toBe(RECORD_WITHHELD);
    expect(sent.reEncoded).toEqual({ line: JSON.stringify({ inner: RECORD_WITHHELD }) });
    expect((sent.otherQuoting as JsonObject).line).toBe(RECORD_WITHHELD);
  });

  it("withholds whole any text or value repeating a value of a view the client sent that the model is not shown", () => {
    const { context, binding: runtime } = setup();
    context.client.sendView({
      settled: true,
      nodes: [
        kioskNode("r-pay", { role: "button", text: "Pay", handle: "pay", path: "screen/actions/pay" }, ["pay"]),
        kioskNode("r-account", { role: "text", text: "Account", handle: `h-${DECLARED}`, accountNo: UNDECLARED })
      ]
    });
    const sent = runtime.projectForModel!({
      said: `The control h-${DECLARED} did not answer.`,
      keyed: { [UNDECLARED]: 1, other: "kept" },
      untouched: "Pay 12.50 for the Night ferry at the kiosk",
      deep: { list: [`see ${UNDECLARED.toUpperCase()}`, "and this"] }
    });
    expect(marksIn(sent)).toEqual([]);
    expect(sent.said).toBe(VALUE_WITHHELD);
    expect(sent.keyed).toBe(VALUE_WITHHELD);
    // `pay` is a value the kiosk does not show, but the model is shown "Pay" anyway, so text naming it stands.
    expect(sent.untouched).toBe("Pay 12.50 for the Night ferry at the kiosk");
    expect(sent.deep).toEqual({ list: [VALUE_WITHHELD, "and this"] });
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
