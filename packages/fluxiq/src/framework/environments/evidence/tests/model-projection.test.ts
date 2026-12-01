// The kiosk's projection of model text (`projectForModel`). A saved identity
// record exactly as Core writes it keeps only the attributes the kiosk shows;
// any other value shaped like a record or an attribute map, however it is
// wrapped or written, is withheld whole; and text that repeats a value the
// model is not shown, of a record in the request or a view the client sent, is
// withheld whole. The chain the projection closes is Core's own: a saved Flow's
// step read back into a draft (`automationStudioFlowDraftSeedFromFlow`), and the
// draft rendered as the model's `core.flow_draft` entry.

import { ENVIRONMENT_TEXT_WITHHELD_SENTENCE } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioFlowDraftEntry } from "../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioFlowDraftSeedFromFlow, automationStudioLlmResolverWithDomainInstructions, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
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

describe("the kiosk's projection of what a model reads", () => {
  it("reads a saved Flow back into the draft, and the draft entry the model is sent keeps only shown attributes", () => {
    const seed = automationStudioFlowDraftSeedFromFlow({
      nodes: [{ id: "node.pay", definitionId: "kiosk.pay", parameterValues: { target: RECORD, amount: 18 }, metadata: { declaredConsequences: ["move_money"] } }],
      edges: []
    });
    const entry = automationStudioFlowDraftEntry({ steps: seed.steps })!;
    // Without the projection the seeded step carries the whole record into the entry.
    expect(marksIn(entry.value)).toEqual([DECLARED, UNDECLARED]);
    const sent = project({ evidenceLoop: { evidence: [entry as unknown as JsonObject] } });
    expect(marksIn(sent)).toEqual([]);
    expect(JSON.stringify(sent)).toContain(JSON.stringify({ target: { attributes: { role: "button", text: "Pay" } }, amount: 18 }));
    // The draft itself, which the Flow is assembled from again, still holds the whole record.
    expect(seed.steps[0]!.input.parameters).toEqual({ target: RECORD, amount: 18 });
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
